import { writePngCharacterCard, createMinimalPng } from '../lib/png-parser.js';

// ──────────────────────────────────────────────
// Base provider utilities & CORS proxy helpers
// ──────────────────────────────────────────────

/**
 * @typedef {Object} BrowseCard
 * @property {string} id
 * @property {string} name
 * @property {string} creator
 * @property {string} tagline
 * @property {string[]} tags
 * @property {string} avatarUrl
 * @property {number} stat1
 * @property {string} stat1Label
 * @property {string} stat1Icon - "star"|"download"|"heart"|"eye"|"message"|"hash"
 * @property {number} stat2
 * @property {string} stat2Label
 * @property {string} stat2Icon
 * @property {number} stat3
 * @property {string} stat3Label
 * @property {string} stat3Icon
 * @property {boolean} nsfw
 * @property {string} externalUrl
 * @property {*} _raw
 */

/**
 * @typedef {Object} CardDetail
 * @property {string} [description]
 * @property {string} [personality]
 * @property {string} [scenario]
 * @property {string} [firstMessage]
 * @property {string} [exampleDialogs]
 * @property {string[]} [alternateGreetings]
 * @property {string} [creatorNotes]
 * @property {boolean} [hasLorebook]
 * @property {{title:string, content:string}[]} [extra]
 */

/**
 * @typedef {Object} SearchParams
 * @property {string} query
 * @property {number} page
 * @property {string} sort
 * @property {boolean} nsfw
 * @property {string[]} includeTags
 * @property {string[]} excludeTags
 * @property {boolean} sortAsc
 * @property {string} minTokens
 * @property {string} maxTokens
 * @property {Object<string,boolean>} features
 * @property {Object<string,boolean>} extraToggles
 */

/**
 * @typedef {Object} SortOption
 * @property {string} value
 * @property {string} label
 * @property {string} [group]
 */

/**
 * @typedef {Object} FilterFeature
 * @property {string} key
 * @property {string} label
 * @property {string} icon
 */

/**
 * @typedef {Object} ProviderConfig
 * @property {string} id
 * @property {string} name
 * @property {string} icon
 * @property {string} siteName
 * @property {SortOption[]} sortOptions
 * @property {string} defaultSort
 * @property {FilterFeature[]} features
 * @property {boolean} hasSortDirection
 * @property {boolean} hasTokenFilters
 * @property {{key:string, label:string, icon:string}[]} extraToggles
 * @property {boolean} nsfwAvailable
 * @property {"free"|"login"|"wyvern"} nsfwMode
 * @property {(params: SearchParams) => Promise<{cards: BrowseCard[], totalCount: number}>} search
 * @property {(card: BrowseCard) => Promise<CardDetail|null>} fetchDetail
 * @property {(card: BrowseCard, detail?: CardDetail) => Promise<void>} importCard
 * @property {(card: BrowseCard) => string} getAvatarUrl
 * @property {(card: BrowseCard) => string} getExternalUrl
 */

let _corsProxyAvailable = null;

/**
 * Get SillyTavern request headers (includes CSRF token).
 * @returns {Object}
 */
export function getSTHeaders() {
    try {
        const ctx = SillyTavern.getContext();
        return ctx.getRequestHeaders();
    } catch {
        return { 'Content-Type': 'application/json' };
    }
}

/**
 * Check if the ST CORS proxy is available.
 * @returns {Promise<boolean>}
 */
export async function isCorsProxyAvailable() {
    if (_corsProxyAvailable !== null) return _corsProxyAvailable;
    try {
        const res = await fetch('/proxy/https://example.com', {
            method: 'HEAD',
            headers: getSTHeaders(),
        });
        // If we get anything other than 404 with the "disabled" message, it's available
        _corsProxyAvailable = res.status !== 404;
    } catch {
        _corsProxyAvailable = false;
    }
    return _corsProxyAvailable;
}

/**
 * Proxy a GET/POST request through SillyTavern's /proxy/ endpoint.
 * Falls back to corsproxy.io if ST proxy is disabled.
 *
 * @param {string} url - Full external URL
 * @param {Object} [init] - Fetch init options
 * @param {string} [init.method]
 * @param {Object} [init.headers]
 * @param {string|undefined} [init.body]
 * @returns {Promise<Response>}
 */
export async function proxyFetch(url, init = {}) {
    const method = init.method || 'GET';
    const headers = { ...getSTHeaders(), ...(init.headers || {}) };

    // Try ST's built-in proxy first
    try {
        const res = await fetch(`/proxy/${url}`, {
            method,
            headers,
            body: init.body || undefined,
        });
        if (res.status === 404) {
            // Proxy disabled — fall through to corsproxy.io
            const text = await res.text();
            if (text.includes('CORS proxy is disabled')) {
                console.warn('[chub-search] ST CORS proxy disabled, trying corsproxy.io');
            } else {
                return res; // actual 404 from upstream
            }
        } else {
            return res;
        }
    } catch (err) {
        console.warn('[chub-search] ST proxy error:', err.message);
    }

    // Fallback: corsproxy.io
    const corsUrl =
        method === 'GET'
            ? `https://corsproxy.io/?url=${encodeURIComponent(url)}`
            : `https://corsproxy.io/?url=${encodeURIComponent(url)}`;

    // Remove ST-specific headers for external proxy
    const cleanHeaders = { ...(init.headers || {}) };
    delete cleanHeaders['X-CSRF-Token'];
    delete cleanHeaders['x-csrf-token'];

    return fetch(corsUrl, {
        method,
        headers: cleanHeaders,
        body: init.body || undefined,
    });
}

/**
 * Proxy-fetch and return JSON.
 * @param {string} url
 * @param {Object} [init]
 * @returns {Promise<*>}
 */
export async function proxyFetchJSON(url, init = {}) {
    const res = await proxyFetch(url, init);
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Upstream ${res.status}: ${text.slice(0, 300)}`);
    }
    return res.json();
}

/**
 * Proxy-fetch and return a Blob (for images/PNGs).
 * @param {string} url
 * @param {Object} [init]
 * @returns {Promise<Blob>}
 */
export async function proxyFetchBlob(url, init = {}) {
    const res = await proxyFetch(url, init);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    return res.blob();
}

/**
 * Get a proxied avatar URL for use in <img> tags.
 * @param {string} url - Original avatar URL
 * @returns {string}
 */
export function getProxiedImageUrl(url) {
    if (!url) return '';
    // Use ST proxy path for images
    return `/proxy/${url}`;
}

/**
 * Import a character via SillyTavern's built-in importFromExternalUrl.
 * Works for Chub, Pygmalion, and other supported domains.
 * @param {string} url - Character URL (e.g., https://chub.ai/characters/user/name)
 * @returns {Promise<void>}
 */
export async function importViaSTUrl(url) {
    const ctx = SillyTavern.getContext();
    if (typeof ctx.importFromExternalUrl === 'function') {
        await ctx.importFromExternalUrl(url);
    } else {
        // Fallback: POST to /api/content/importURL directly
        const res = await fetch('/api/content/importURL', {
            method: 'POST',
            headers: getSTHeaders(),
            body: JSON.stringify({ url }),
        });
        if (!res.ok) throw new Error(`Import failed: ${res.status}`);

        const data = await res.blob();
        const fileName = res.headers.get('Content-Disposition')?.match(/filename="?([^"]+)"?/)?.[1] || 'character.png';

        // Upload the blob as a character
        const formData = new FormData();
        formData.append('avatar', data, fileName);
        formData.append('file_type', 'png');

        const stHeaders = getSTHeaders();
        delete stHeaders['Content-Type']; // let browser set multipart boundary

        const uploadRes = await fetch('/api/characters/import', {
            method: 'POST',
            headers: stHeaders,
            body: formData,
        });
        if (!uploadRes.ok) throw new Error(`Character upload failed: ${uploadRes.status}`);

        // Refresh character list
        if (typeof ctx.getCharacters === 'function') {
            await ctx.getCharacters();
        }
    }
}

/**
 * Merge all character definition fields into a single description string.
 * This consolidates description, personality, scenario, system_prompt, etc.
 * into one block so SillyTavern shows everything in the Description field.
 *
 * @param {Object} v2Data - Character data with separate fields
 * @returns {string} - Merged description text
 */
function buildMergedDescription(v2Data) {
    const parts = [];

    // Main description / persona
    const desc = (v2Data.description || '').trim();
    if (desc) {
        parts.push(desc);
    }

    // Personality
    const personality = (v2Data.personality || '').trim();
    if (personality && personality !== desc) {
        parts.push(`[Personality]\n${personality}`);
    }

    // Scenario
    const scenario = (v2Data.scenario || '').trim();
    if (scenario) {
        parts.push(`[Scenario]\n${scenario}`);
    }

    // System prompt
    const sysPrompt = (v2Data.system_prompt || '').trim();
    if (sysPrompt) {
        parts.push(`[System Prompt]\n${sysPrompt}`);
    }

    // Post-history instructions
    const postHist = (v2Data.post_history_instructions || '').trim();
    if (postHist) {
        parts.push(`[Post-History Instructions]\n${postHist}`);
    }

    return parts.join('\n\n');
}

/**
 * Import a character from V2 JSON data + avatar blob.
 * Used for providers that don't have a direct URL import in ST.
 *
 * Creates a proper PNG character card by embedding the V2 JSON into
 * the PNG's tEXt chunk (keyword "chara"), then uploads it as a single
 * PNG file to /api/characters/import. This ensures avatar + data are
 * imported together atomically.
 *
 * @param {Object} v2Data - Character V2 JSON (name, description, personality, etc.)
 * @param {Blob|null} avatarBlob - Avatar image blob (PNG, WebP, JPG, etc.)
 * @param {string} [avatarFileName] - Avatar filename
 * @returns {Promise<void>}
 */
export async function importViaJSON(v2Data, avatarBlob, avatarFileName = 'avatar.png') {
    const ctx = SillyTavern.getContext();

    // Merge all definition fields into one description block
    const mergedDescription = buildMergedDescription(v2Data);

    // Build a character card V2 spec wrapper
    const cardData = {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: {
            name: v2Data.name || 'Unknown',
            description: mergedDescription,
            personality: '',
            scenario: '',
            first_mes: v2Data.first_mes || '',
            mes_example: v2Data.mes_example || '',
            creator_notes: v2Data.creator_notes || '',
            system_prompt: '',
            post_history_instructions: '',
            tags: v2Data.tags || [],
            creator: v2Data.creator || '',
            character_version: v2Data.character_version || '',
            alternate_greetings: v2Data.alternate_greetings || [],
            extensions: v2Data.extensions || {},
            character_book: v2Data.character_book || undefined,
        },
    };

    // Strategy: embed JSON into PNG and upload as PNG character card
    // This ensures avatar and data are imported together in one request
    let pngBlob;

    if (avatarBlob && avatarBlob.size > 0) {
        // Convert avatar to PNG if needed, then embed character data
        let pngAvatarBlob = avatarBlob;

        // If avatar is not PNG (e.g., WebP), convert it to PNG via canvas
        if (avatarBlob.type && !avatarBlob.type.includes('png')) {
            try {
                pngAvatarBlob = await convertToPng(avatarBlob);
            } catch (convErr) {
                console.warn('[chub-search] Avatar conversion to PNG failed:', convErr.message);
                // Fall back to JSON-only import
                pngAvatarBlob = null;
            }
        }

        if (pngAvatarBlob) {
            try {
                pngBlob = await writePngCharacterCard(pngAvatarBlob, cardData);
            } catch (embedErr) {
                console.warn('[chub-search] PNG embedding failed:', embedErr.message);
                pngBlob = null;
            }
        }
    }

    if (pngBlob) {
        // Upload as PNG character card (avatar + JSON in one file)
        const formData = new FormData();
        formData.append('avatar', pngBlob, 'character.png');
        formData.append('file_type', 'png');

        const stHeaders = getSTHeaders();
        delete stHeaders['Content-Type'];

        const res = await fetch('/api/characters/import', {
            method: 'POST',
            headers: stHeaders,
            body: formData,
        });

        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`Import failed: ${res.status} ${errText}`);
        }
    } else {
        // Fallback: upload JSON only (no avatar)
        const jsonBlob = new Blob([JSON.stringify(cardData)], { type: 'application/json' });
        const formData = new FormData();
        formData.append('avatar', jsonBlob, 'character.json');
        formData.append('file_type', 'json');

        const stHeaders = getSTHeaders();
        delete stHeaders['Content-Type'];

        const res = await fetch('/api/characters/import', {
            method: 'POST',
            headers: stHeaders,
            body: formData,
        });

        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`Import failed: ${res.status} ${errText}`);
        }
    }

    // Refresh character list
    if (typeof ctx.getCharacters === 'function') {
        await ctx.getCharacters();
    }
}

/**
 * Convert an image blob (WebP, JPG, etc.) to PNG via canvas.
 * @param {Blob} blob
 * @returns {Promise<Blob>}
 */
async function convertToPng(blob) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(blob);
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            URL.revokeObjectURL(url);
            canvas.toBlob((pngBlob) => {
                if (pngBlob) resolve(pngBlob);
                else reject(new Error('Canvas toBlob returned null'));
            }, 'image/png');
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Failed to load image'));
        };
        img.src = url;
    });
}

/**
 * Format a number for display (1K, 1.5M, etc.)
 * @param {number} n
 * @returns {string}
 */
export function fmtNum(n) {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
}
