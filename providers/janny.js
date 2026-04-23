// ──────────────────────────────────────────────
// Provider: JannyAI (MeiliSearch-based)
// ──────────────────────────────────────────────
import { proxyFetch, proxyFetchJSON, importViaJSON, proxyFetchBlob, getProxiedImageUrl } from './base.js';

const JANNY_SEARCH_URL = 'https://search.jannyai.com/multi-search';
const JANNY_IMAGE_BASE = 'https://image.jannyai.com/bot-avatars/';
const JANNY_SITE_BASE = 'https://jannyai.com';
const JANNY_FALLBACK_TOKEN = '88a6463b66e04fb07ba87ee3db06af337f492ce511d93df6e2d2968cb2ff2b30';

// ── Tag map (ID → name) ──
const JANNY_TAG_MAP = {
    1: 'Male', 2: 'Female', 3: 'Non-binary', 4: 'Celebrity', 5: 'OC',
    6: 'Fictional', 7: 'Real', 8: 'Game', 9: 'Anime', 10: 'Historical',
    11: 'Royalty', 12: 'Detective', 13: 'Hero', 14: 'Villain', 15: 'Magical',
    16: 'Non-human', 17: 'Monster', 18: 'Monster Girl', 19: 'Alien', 20: 'Robot',
    21: 'Politics', 22: 'Vampire', 23: 'Giant', 24: 'OpenAI', 25: 'Elf',
    26: 'Multiple', 27: 'VTuber', 28: 'Dominant', 29: 'Submissive', 30: 'Scenario',
    31: 'Pokemon', 32: 'Assistant', 34: 'Non-English', 36: 'Philosophy',
    38: 'RPG', 39: 'Religion', 41: 'Books', 42: 'AnyPOV', 43: 'Angst',
    44: 'Demi-Human', 45: 'Enemies to Lovers', 46: 'Smut', 47: 'MLM',
    48: 'WLW', 49: 'Action', 50: 'Romance', 51: 'Horror', 52: 'Slice of Life',
    53: 'Fantasy', 54: 'Drama', 55: 'Comedy', 56: 'Mystery', 57: 'Sci-Fi',
    59: 'Yandere', 60: 'Furry', 61: 'Movies/TV',
};

const JANNY_TAG_REVERSE = {};
for (const [id, name] of Object.entries(JANNY_TAG_MAP)) {
    JANNY_TAG_REVERSE[name.toLowerCase()] = Number(id);
}

function jannyTagNames(ids) {
    return (ids || []).map((id) => JANNY_TAG_MAP[id] || `Tag ${id}`);
}

function jannyTagNamesToIds(names) {
    return names
        .map((n) => JANNY_TAG_REVERSE[n.toLowerCase()])
        .filter((id) => id !== undefined)
        .map(String);
}

let cachedToken = '';

async function getSearchToken() {
    if (cachedToken) return cachedToken;
    // Try to scrape the token from client-config JS
    try {
        const pageRes = await proxyFetch(`${JANNY_SITE_BASE}/characters/search`);
        if (pageRes.ok) {
            const html = await pageRes.text();
            const configMatch = html.match(/client-config\.[a-zA-Z0-9_-]+\.js/);
            if (configMatch) {
                const cfgRes = await proxyFetch(`${JANNY_SITE_BASE}/_astro/${configMatch[0]}`);
                if (cfgRes.ok) {
                    const cfgJs = await cfgRes.text();
                    const tokenMatch = cfgJs.match(/"([a-f0-9]{64})"/);
                    if (tokenMatch?.[1]) {
                        cachedToken = tokenMatch[1];
                        return cachedToken;
                    }
                }
            }
        }
    } catch {
        /* fall through */
    }
    cachedToken = JANNY_FALLBACK_TOKEN;
    return cachedToken;
}

/** Decode Astro's [type, data] serialization format */
function decodeAstro(value) {
    if (!Array.isArray(value)) return value;
    const [type, data] = value;
    if (type === 0) {
        if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
            const decoded = {};
            for (const [key, val] of Object.entries(data)) {
                decoded[key] = decodeAstro(val);
            }
            return decoded;
        }
        return data;
    } else if (type === 1) {
        return data.map((item) => decodeAstro(item));
    }
    return data;
}

/** Parse character data from JannyAI page HTML */
function parseCharFromHtml(html) {
    if (!html || html.includes('Just a moment') || html.includes('cf-challenge')) return null;
    let astroMatch = html.match(/astro-island[^>]*component-export="CharacterButtons"[^>]*props="([^"]+)"/);
    if (!astroMatch) astroMatch = html.match(/astro-island[^>]*props="([^"]*character[^"]*)"/);
    if (!astroMatch?.[1]) return null;
    try {
        const decoded = astroMatch[1]
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&#39;/g, "'");
        const propsJson = JSON.parse(decoded);
        return decodeAstro(propsJson.character);
    } catch {
        return null;
    }
}

/** @type {import('./base.js').ProviderConfig} */
export const jannyProvider = {
    id: 'janny',
    name: 'JannyAI',
    icon: '🤖',
    siteName: 'JannyAI',
    defaultSort: 'newest',
    sortOptions: [
        { value: 'newest', label: 'Newest', group: 'Date' },
        { value: 'oldest', label: 'Oldest', group: 'Date' },
        { value: 'tokens_desc', label: 'Most Tokens', group: 'Tokens' },
        { value: 'tokens_asc', label: 'Least Tokens', group: 'Tokens' },
        { value: 'relevant', label: 'Relevance', group: 'Search' },
    ],
    features: [],
    hasSortDirection: false,
    hasTokenFilters: true,
    extraToggles: [{ key: 'showLowQuality', label: 'Show Low Quality', icon: 'fa-ban' }],
    nsfwAvailable: true,
    nsfwMode: 'free',

    getAvatarUrl(card) {
        const raw = card._raw;
        return raw?.avatar ? getProxiedImageUrl(`${JANNY_IMAGE_BASE}${raw.avatar}`) : '';
    },

    getExternalUrl(card) {
        const raw = card._raw;
        const slug = card.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');
        return `https://jannyai.com/characters/${raw?.id || card.id}_character-${slug}`;
    },

    async search(p) {
        const sortMap = {
            newest: ['createdAtStamp:desc'],
            oldest: ['createdAtStamp:asc'],
            tokens_desc: ['totalToken:desc'],
            tokens_asc: ['totalToken:asc'],
            relevant: [],
        };

        const filters = [];
        filters.push(`totalToken >= ${parseInt(p.minTokens) || 29}`);
        filters.push(`totalToken <= ${parseInt(p.maxTokens) || 100000}`);
        if (!p.nsfw) filters.push('isNsfw = false');
        if (!p.extraToggles.showLowQuality) filters.push('isLowQuality = false');

        if (p.includeTags.length > 0) {
            const ids = jannyTagNamesToIds(p.includeTags);
            if (ids.length > 0) {
                const tagClauses = ids.map((id) => `tagIds = ${id}`);
                filters.push(tagClauses.join(' AND '));
            }
        }

        const sortArr = sortMap[p.sort] || sortMap.newest || [];

        const body = {
            queries: [
                {
                    indexUid: 'janny-characters',
                    q: p.query,
                    facets: ['isLowQuality', 'isNsfw', 'tagIds', 'totalToken'],
                    attributesToCrop: ['description:300'],
                    cropMarker: '...',
                    filter: filters,
                    attributesToHighlight: ['name', 'description'],
                    highlightPreTag: '__ais-highlight__',
                    highlightPostTag: '__/ais-highlight__',
                    hitsPerPage: 80,
                    page: parseInt(p.page) || 1,
                    ...(sortArr.length > 0 ? { sort: sortArr } : {}),
                },
            ],
        };

        const token = await getSearchToken();

        const res = await proxyFetch(JANNY_SEARCH_URL, {
            method: 'POST',
            headers: {
                Accept: '*/*',
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                Origin: JANNY_SITE_BASE,
                Referer: `${JANNY_SITE_BASE}/`,
            },
            body: JSON.stringify(body),
        });

        if (!res.ok) throw new Error(`JannyAI search error ${res.status}`);
        const raw = await res.json();
        const result = raw?.results?.[0];
        let hits = result?.hits || [];
        const totalPages = result?.totalPages || 1;

        // Client-side exclude tag filtering
        if (p.excludeTags.length > 0) {
            const lowerExclude = p.excludeTags.map((t) => t.toLowerCase());
            hits = hits.filter((h) => {
                const charTagNames = jannyTagNames(h.tagIds || []).map((t) => t.toLowerCase());
                return !lowerExclude.some((et) => charTagNames.includes(et));
            });
        }

        return {
            cards: hits.map((h) => ({
                id: String(h.id || ''),
                name: h.name || 'Unnamed',
                creator: h.creatorUsername || '',
                tagline: (h.description || '').replace(/<[^>]*>/g, '').slice(0, 200),
                tags: jannyTagNames(h.tagIds),
                avatarUrl: h.avatar ? getProxiedImageUrl(`${JANNY_IMAGE_BASE}${h.avatar}`) : '',
                stat1: h.totalToken || 0,
                stat1Label: 'Tokens',
                stat1Icon: 'hash',
                stat2: 0,
                stat2Label: '',
                stat2Icon: 'star',
                stat3: 0,
                stat3Label: '',
                stat3Icon: 'star',
                nsfw: !!h.isNsfw,
                externalUrl: `https://jannyai.com/characters/${h.id}_character-${(h.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                _raw: h,
            })),
            totalCount: result?.totalHits ?? totalPages * 80,
        };
    },

    async fetchDetail(card) {
        const raw = card._raw;
        const charId = raw?.id || card.id;
        const slug = card.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');

        // Strategy 1: Fetch character page HTML via proxy and parse Astro island props
        try {
            const pageUrl = `${JANNY_SITE_BASE}/characters/${charId}_character-${slug}`;
            const pageRes = await proxyFetch(pageUrl, {
                headers: {
                    Accept: 'text/html,application/xhtml+xml,*/*',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    Referer: 'https://jannyai.com/',
                },
            });
            if (pageRes.ok) {
                const html = await pageRes.text();
                const char = parseCharFromHtml(html);
                if (char && (char.personality || char.firstMessage)) {
                    return {
                        description: char.personality || undefined,
                        scenario: char.scenario || undefined,
                        firstMessage: char.firstMessage || undefined,
                        exampleDialogs: char.exampleDialogs || undefined,
                        creatorNotes: char.description
                            ? typeof char.description === 'string'
                                ? char.description.replace(/<[^>]*>/g, '').trim()
                                : undefined
                            : undefined,
                    };
                }
            }
        } catch {
            /* fall through */
        }

        // Strategy 2: corsproxy.io from browser directly
        try {
            const pageUrl = `${JANNY_SITE_BASE}/characters/${charId}_character-${slug}`;
            const proxyRes = await fetch(`https://corsproxy.io/?url=${encodeURIComponent(pageUrl)}`, {
                headers: { Accept: 'text/html,application/xhtml+xml,*/*' },
            });
            if (proxyRes.ok) {
                const html = await proxyRes.text();
                const char = parseCharFromHtml(html);
                if (char && (char.personality || char.firstMessage)) {
                    return {
                        description: char.personality || undefined,
                        scenario: char.scenario || undefined,
                        firstMessage: char.firstMessage || undefined,
                        exampleDialogs: char.exampleDialogs || undefined,
                        creatorNotes: char.description
                            ? typeof char.description === 'string'
                                ? char.description.replace(/<[^>]*>/g, '').trim()
                                : undefined
                            : undefined,
                    };
                }
            }
        } catch {
            /* fall through */
        }

        // Fallback: use search result data
        const rawDesc = raw?.description || '';
        const plainDesc = typeof rawDesc === 'string' ? rawDesc.replace(/<[^>]*>/g, '').trim() : '';
        if (plainDesc) {
            return { creatorNotes: plainDesc };
        }
        return null;
    },

    async importCard(card, detail) {
        let cardDetail = detail;
        if (!cardDetail) cardDetail = await this.fetchDetail(card);

        const descriptionText = cardDetail?.description || '';
        const personalityText = cardDetail?.personality || '';

        const v2 = {
            name: card.name,
            description: descriptionText || personalityText,
            personality: personalityText && descriptionText ? personalityText : '',
            scenario: cardDetail?.scenario || '',
            first_mes: cardDetail?.firstMessage || '',
            mes_example: cardDetail?.exampleDialogs || '',
            creator_notes: cardDetail?.creatorNotes || '',
            tags: card.tags,
            creator: card.creator,
            alternate_greetings: cardDetail?.alternateGreetings || [],
            extensions: { janny: { id: card.id } },
        };

        // Fetch avatar
        let avatarBlob = null;
        if (card.avatarUrl) {
            try {
                const raw = card._raw;
                const avatarUrl = raw?.avatar ? `${JANNY_IMAGE_BASE}${raw.avatar}` : '';
                if (avatarUrl) {
                    avatarBlob = await proxyFetchBlob(avatarUrl);
                }
            } catch {
                /* ignore */
            }
        }

        await importViaJSON(v2, avatarBlob, 'avatar.webp');
    },
};
