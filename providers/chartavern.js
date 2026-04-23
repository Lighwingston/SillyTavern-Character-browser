// ──────────────────────────────────────────────
// Provider: CharacterTavern
// ──────────────────────────────────────────────
import { proxyFetch, proxyFetchJSON, proxyFetchBlob, importViaJSON, getProxiedImageUrl, getSTHeaders } from './base.js';

const CT_API_BASE = 'https://character-tavern.com/api';
const CT_CARDS_CDN = 'https://cards.character-tavern.com';

// Session cookie stored in memory (extension-scoped)
let ctSessionCookie = '';

function ctHeaders() {
    const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
    };
    if (ctSessionCookie) {
        headers['Cookie'] = ctSessionCookie;
    }
    return headers;
}

/**
 * Set the CharacterTavern session cookie.
 * @param {string} cookie
 */
export function setCTCookie(cookie) {
    let value = cookie.trim();
    if (value.startsWith('session=')) {
        value = value.slice('session='.length).trim();
    }
    ctSessionCookie = `session=${value}`;
}

/**
 * Clear the CharacterTavern session cookie.
 */
export function clearCTCookie() {
    ctSessionCookie = '';
}

/**
 * Check if a CT session cookie is set.
 * @returns {boolean}
 */
export function hasCTSession() {
    return !!ctSessionCookie;
}

/** @type {import('./base.js').ProviderConfig} */
export const chartavernProvider = {
    id: 'chartavern',
    name: 'CharacterTavern',
    icon: '🍺',
    siteName: 'CharacterTavern',
    defaultSort: 'most_popular',
    sortOptions: [
        { value: 'most_popular', label: 'Most Popular' },
        { value: 'trending', label: 'Trending' },
        { value: 'newest', label: 'Newest' },
        { value: 'oldest', label: 'Oldest' },
        { value: 'most_likes', label: 'Most Liked' },
    ],
    features: [{ key: 'lore', label: 'Lorebook', icon: 'fa-book' }],
    hasSortDirection: false,
    hasTokenFilters: true,
    extraToggles: [{ key: 'isOC', label: 'Original Character', icon: 'fa-star' }],
    nsfwAvailable: false,
    nsfwMode: 'login',

    getAvatarUrl(card) {
        return getProxiedImageUrl(
            `${CT_CARDS_CDN}/cdn-cgi/image/format=auto,width=320,quality=85/${card.id}.png`,
        );
    },

    getExternalUrl(card) {
        return `https://character-tavern.com/character/${card.id}`;
    },

    async search(p) {
        const params = new URLSearchParams();
        params.set('query', p.query);
        params.set('sort', p.sort);
        params.set('page', String(p.page));
        params.set('limit', '60');

        if (p.includeTags.length > 0) params.set('tags', p.includeTags.join(','));

        // Build exclude tags — merge explicit excludes with nsfw tag when nsfw is off
        const excludeList = p.excludeTags.slice();
        if (!p.nsfw && !excludeList.includes('nsfw')) {
            excludeList.push('nsfw');
        }
        if (excludeList.length > 0) params.set('exclude_tags', excludeList.join(','));

        if (p.minTokens && p.minTokens !== '0') params.set('minimum_tokens', p.minTokens);
        if (p.maxTokens && p.maxTokens !== '0') params.set('maximum_tokens', p.maxTokens);
        if (p.features.lore) params.set('hasLorebook', 'true');
        if (p.extraToggles.isOC) params.set('isOC', 'true');

        const res = await proxyFetch(`${CT_API_BASE}/search/cards?${params}`, {
            headers: ctHeaders(),
        });
        if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`Search failed: ${res.status} ${text.slice(0, 200)}`);
        }
        const data = await res.json();
        const hits = data?.hits || [];

        return {
            cards: hits.map((h) => ({
                id: h.path || '',
                name: h.name || 'Unnamed',
                creator: h.author || (h.path || '').split('/')[0] || '',
                tagline: h.tagline || '',
                tags: Array.isArray(h.tags) ? h.tags : [],
                avatarUrl: h.path
                    ? getProxiedImageUrl(
                          `${CT_CARDS_CDN}/cdn-cgi/image/format=auto,width=320,quality=85/${h.path}.png`,
                      )
                    : '',
                stat1: h.downloads || 0,
                stat1Label: 'Downloads',
                stat1Icon: 'download',
                stat2: h.likes || 0,
                stat2Label: 'Likes',
                stat2Icon: 'heart',
                stat3: h.totalTokens || 0,
                stat3Label: 'Tokens',
                stat3Icon: 'hash',
                nsfw: !!h.isNSFW,
                externalUrl: `https://character-tavern.com/character/${h.path}`,
                _raw: h,
            })),
            totalCount: data?.totalHits ?? (data?.totalPages ? data.totalPages * 60 : hits.length),
        };
    },

    async fetchDetail(card) {
        const parts = card.id.split('/');
        if (parts.length < 2) return null;
        try {
            const res = await proxyFetch(
                `${CT_API_BASE}/character/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`,
                { headers: ctHeaders() },
            );
            if (!res.ok) return null;
            const data = await res.json();
            const c = data?.card;
            if (!c) return null;
            return {
                description: c.definition_character_description || undefined,
                personality: c.definition_personality || undefined,
                scenario: c.definition_scenario || undefined,
                firstMessage: c.definition_first_message || undefined,
                exampleDialogs: c.definition_example_messages || undefined,
                creatorNotes: c.description || undefined,
                hasLorebook: !!c.lorebookId,
            };
        } catch (err) {
            console.error('[chub-search] CharTavern detail error:', err);
            return null;
        }
    },

    async importCard(card, detail) {
        // Download the PNG card which has embedded V2 JSON and upload directly to ST
        // ST's import endpoint handles PNG parsing server-side
        try {
            const pngBlob = await proxyFetchBlob(`${CT_CARDS_CDN}/${encodeURI(card.id)}.png`);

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
                throw new Error(`PNG import failed: ${res.status} ${errText}`);
            }

            // Refresh character list
            try {
                const ctx = SillyTavern.getContext();
                if (typeof ctx.getCharacters === 'function') {
                    await ctx.getCharacters();
                }
            } catch { /* ignore */ }

            return;
        } catch (pngErr) {
            console.warn('[chub-search] PNG import failed, trying JSON import:', pngErr.message);
        }

        // Fallback: build V2 JSON from detail data
        let cardDetail = detail;
        if (!cardDetail) cardDetail = await this.fetchDetail(card);

        const v2 = {
            name: card.name,
            description: cardDetail?.description || '',
            personality: cardDetail?.personality || '',
            scenario: cardDetail?.scenario || '',
            first_mes: cardDetail?.firstMessage || '',
            mes_example: cardDetail?.exampleDialogs || '',
            creator_notes: cardDetail?.creatorNotes || '',
            tags: card.tags,
            creator: card.creator,
            alternate_greetings: cardDetail?.alternateGreetings || [],
            extensions: { chartavern: { id: card.id } },
        };

        let avatarBlob = null;
        try {
            avatarBlob = await proxyFetchBlob(
                `${CT_CARDS_CDN}/cdn-cgi/image/format=auto,width=320,quality=85/${card.id}.png`,
            );
        } catch {
            /* ignore */
        }

        await importViaJSON(v2, avatarBlob, 'avatar.png');
    },
};
