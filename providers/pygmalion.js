// ──────────────────────────────────────────────
// Provider: Pygmalion (Connect RPC)
// ──────────────────────────────────────────────
import { proxyFetch, proxyFetchJSON, proxyFetchBlob, importViaJSON, getProxiedImageUrl } from './base.js';

const PYG_API_BASE = 'https://server.pygmalion.chat/galatea.v1.PublicCharacterService';
const PYG_AUTH_URL = 'https://auth.pygmalion.chat/session';
const PYG_ORIGIN = 'https://pygmalion.chat';
const PYG_ASSETS_BASE = 'https://assets.pygmalion.chat';

// In-memory token store
let pygToken = '';

/**
 * Login to Pygmalion.
 * @param {string} username
 * @param {string} password
 * @returns {Promise<string>} token
 */
export async function pygmalionLogin(username, password) {
    const body = new URLSearchParams({ username, password }).toString();

    const res = await proxyFetch(PYG_AUTH_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: PYG_ORIGIN,
            Referer: `${PYG_ORIGIN}/`,
        },
        body,
    });

    const text = await res.text();

    if (res.ok) {
        let token = '';
        try {
            const data = JSON.parse(text);
            token = data?.token || data?.idToken || data?.access_token || '';
        } catch {
            if (text.length > 20 && text.length < 4096 && !text.includes('<')) {
                token = text.trim();
            }
        }
        if (token) {
            pygToken = token;
            return token;
        }
    }

    throw new Error('Login failed: ' + text.slice(0, 200));
}

/**
 * Logout from Pygmalion.
 */
export function pygmalionLogout() {
    pygToken = '';
}

/**
 * Check if Pygmalion session is active.
 * @returns {boolean}
 */
export function hasPygmalionSession() {
    return !!pygToken;
}

/**
 * Set Pygmalion token directly.
 * @param {string} token
 */
export function setPygmalionToken(token) {
    pygToken = token;
}

/** @type {import('./base.js').ProviderConfig} */
export const pygmalionProvider = {
    id: 'pygmalion',
    name: 'Pygmalion',
    icon: '🔥',
    siteName: 'Pygmalion',
    defaultSort: 'downloads',
    sortOptions: [
        { value: 'downloads', label: 'Downloads' },
        { value: 'stars', label: 'Stars' },
        { value: 'views', label: 'Views' },
        { value: 'approved_at', label: 'Newest' },
        { value: 'token_count', label: 'Tokens' },
        { value: 'display_name', label: 'Name' },
    ],
    features: [],
    hasSortDirection: true,
    hasTokenFilters: false,
    extraToggles: [],
    nsfwAvailable: false,
    nsfwMode: 'login',

    getAvatarUrl(card) {
        const raw = card._raw;
        const av = raw?.avatarUrl;
        if (!av) return '';
        if (av.startsWith('http')) return getProxiedImageUrl(av);
        return getProxiedImageUrl(`${PYG_ASSETS_BASE}/${av}`);
    },

    getExternalUrl(card) {
        return `https://pygmalion.chat/character/${card.id}`;
    },

    async search(p) {
        const message = {
            query: p.query,
            orderBy: p.sort,
            orderDescending: !p.sortAsc,
            pageSize: 48,
            page: Math.max(0, p.page - 1),
        };

        if (p.includeTags.length > 0) {
            message.tagsNamesInclude = p.includeTags;
        }
        if (p.excludeTags.length > 0) {
            message.tagsNamesExclude = p.excludeTags;
        }

        let data;

        // Authenticated search for NSFW
        if (p.nsfw && pygToken) {
            message.includeSensitive = true;
            const res = await proxyFetch(`${PYG_API_BASE}/CharacterSearch`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: `Bearer ${pygToken}`,
                },
                body: JSON.stringify(message),
            });
            if (!res.ok) throw new Error(`Pygmalion search error ${res.status}`);
            data = await res.json();
        } else {
            // Unauthenticated GET — public SFW results only
            const params = new URLSearchParams({
                connect: 'v1',
                encoding: 'json',
                message: JSON.stringify(message),
            });
            const res = await proxyFetch(`${PYG_API_BASE}/CharacterSearch?${params}`, {
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) throw new Error(`Pygmalion search error ${res.status}`);
            data = await res.json();
        }

        const chars = data?.characters || [];
        const totalItems = parseInt(data?.totalItems || '0', 10);

        return {
            cards: chars.map((c) => {
                const owner = c.owner || {};
                const av = c.avatarUrl;
                let avatarProxyUrl = '';
                if (av) {
                    avatarProxyUrl = av.startsWith('http')
                        ? getProxiedImageUrl(av)
                        : getProxiedImageUrl(`${PYG_ASSETS_BASE}/${av}`);
                }
                return {
                    id: c.id || '',
                    name: c.displayName || 'Unnamed',
                    creator: owner.username || owner.displayName || '',
                    tagline: c.description || '',
                    tags: Array.isArray(c.tags) ? c.tags : [],
                    avatarUrl: avatarProxyUrl,
                    stat1: c.downloads || 0,
                    stat1Label: 'Downloads',
                    stat1Icon: 'download',
                    stat2: c.stars || 0,
                    stat2Label: 'Stars',
                    stat2Icon: 'star',
                    stat3: c.chatCount || 0,
                    stat3Label: 'Chats',
                    stat3Icon: 'message',
                    nsfw: !!c.isSensitive,
                    externalUrl: `https://pygmalion.chat/character/${c.id}`,
                    _raw: c,
                };
            }),
            totalCount: totalItems,
        };
    },

    async fetchDetail(card) {
        const message = { characterMetaId: card.id };

        let data;
        if (pygToken) {
            const res = await proxyFetch(`${PYG_API_BASE}/Character`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: `Bearer ${pygToken}`,
                },
                body: JSON.stringify(message),
            });
            if (!res.ok) return null;
            data = await res.json();
        } else {
            const params = new URLSearchParams({
                connect: 'v1',
                encoding: 'json',
                message: JSON.stringify(message),
            });
            const res = await proxyFetch(`${PYG_API_BASE}/Character?${params}`, {
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) return null;
            data = await res.json();
        }

        const char = data?.character;
        if (!char) return null;
        const pers = char.personality || {};

        return {
            description: pers.persona || undefined,
            firstMessage: pers.greeting || undefined,
            exampleDialogs: pers.mesExample || undefined,
            creatorNotes: pers.characterNotes || undefined,
            alternateGreetings: Array.isArray(pers.alternateGreetings)
                ? pers.alternateGreetings.filter(Boolean)
                : [],
        };
    },

    async importCard(card, detail) {
        let cardDetail = detail;
        if (!cardDetail) cardDetail = await this.fetchDetail(card);

        const v2 = {
            name: card.name,
            description: cardDetail?.description || '',
            personality: '',
            scenario: '',
            first_mes: cardDetail?.firstMessage || '',
            mes_example: cardDetail?.exampleDialogs || '',
            creator_notes: cardDetail?.creatorNotes || '',
            tags: card.tags,
            creator: card.creator,
            alternate_greetings: cardDetail?.alternateGreetings || [],
            extensions: { pygmalion: { id: card.id } },
        };

        // Fetch avatar
        let avatarBlob = null;
        const raw = card._raw;
        const av = raw?.avatarUrl;
        if (av) {
            try {
                const url = av.startsWith('http') ? av : `https://assets.pygmalion.chat/${av}`;
                avatarBlob = await proxyFetchBlob(url);
            } catch {
                /* ignore */
            }
        }

        await importViaJSON(v2, avatarBlob, 'avatar.webp');
    },
};
