// ──────────────────────────────────────────────
// Provider: Wyvern
// ──────────────────────────────────────────────
import { proxyFetch, proxyFetchJSON, proxyFetchBlob, importViaJSON, getProxiedImageUrl } from './base.js';

const WYVERN_API_BASE = 'https://api.wyvern.chat';
const WYVERN_IMAGE_BASE = 'https://imagedelivery.net';

/** @type {import('./base.js').ProviderConfig} */
export const wyvernProvider = {
    id: 'wyvern',
    name: 'Wyvern',
    icon: '🐉',
    siteName: 'Wyvern',
    defaultSort: 'popular',
    sortOptions: [
        { value: 'popular', label: 'Popular' },
        { value: 'nsfw-popular', label: 'Popular NSFW' },
        { value: 'recommended', label: 'Recommended' },
        { value: 'created_at', label: 'New' },
        { value: 'votes', label: 'Most Likes' },
        { value: 'messages', label: 'Most Messages' },
    ],
    features: [
        { key: 'lore', label: 'Lorebook', icon: 'fa-book' },
        { key: 'greetings', label: 'Alt Greetings', icon: 'fa-comments' },
    ],
    hasSortDirection: false,
    hasTokenFilters: true,
    extraToggles: [],
    nsfwAvailable: false,
    nsfwMode: 'wyvern',

    getAvatarUrl(card) {
        const raw = card._raw;
        const src = raw?.avatar_url || raw?.avatar;
        if (!src) return '';
        if (src.startsWith('http')) return getProxiedImageUrl(src);
        return getProxiedImageUrl(`${WYVERN_IMAGE_BASE}/${src}/public`);
    },

    getExternalUrl(card) {
        return `https://app.wyvern.chat/characters/${card.id}`;
    },

    async search(p) {
        const params = new URLSearchParams({
            page: String(p.page),
            limit: '48',
        });

        if (p.includeTags.length > 0) params.set('tags', p.includeTags.join(','));

        // Search query — when searching, omit sort so results are global
        if (p.query) {
            params.set('q', p.query);
        } else {
            params.set('sort', p.sort);
            params.set('order', p.sortAsc ? 'ASC' : 'DESC');
        }

        // Rating filter (SFW = "none", omit for all content)
        if (!p.nsfw && p.sort !== 'nsfw-popular') params.set('rating', 'none');

        const res = await proxyFetch(`${WYVERN_API_BASE}/exploreSearch/characters?${params}`, {
            headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`Search failed: ${res.status}`);
        const data = await res.json();
        let results = data?.results || [];

        // Client-side exclude tag filtering
        if (p.excludeTags.length > 0) {
            const lowerExclude = p.excludeTags.map((t) => t.toLowerCase());
            results = results.filter((c) => {
                const charTags = (c.tags || []).map((t) => t.toLowerCase());
                return !lowerExclude.some((et) => charTags.includes(et));
            });
        }

        return {
            cards: results.map((c) => {
                const sr = c.statistics_record || c.entity_statistics || {};
                const creatorName = c.creator?.displayName || c.creator?.username || '';
                const src = c.avatar_url || c.avatar;
                let avatarProxyUrl = '';
                if (src) {
                    avatarProxyUrl = src.startsWith('http')
                        ? getProxiedImageUrl(src)
                        : getProxiedImageUrl(`${WYVERN_IMAGE_BASE}/${src}/public`);
                }
                return {
                    id: c.id || '',
                    name: c.name || 'Unnamed',
                    creator: creatorName,
                    tagline: c.tagline || '',
                    tags: Array.isArray(c.tags) ? c.tags : [],
                    avatarUrl: avatarProxyUrl,
                    stat1: sr.likes || sr.total_likes || c.likes || 0,
                    stat1Label: 'Likes',
                    stat1Icon: 'heart',
                    stat2: sr.messages || sr.total_messages || c.messages || 0,
                    stat2Label: 'Messages',
                    stat2Icon: 'message',
                    stat3: sr.views || sr.total_views || c.views || 0,
                    stat3Label: 'Views',
                    stat3Icon: 'eye',
                    nsfw: !!(c.rating && c.rating !== 'none'),
                    externalUrl: `https://app.wyvern.chat/characters/${c.id}`,
                    _raw: c,
                };
            }),
            totalCount: data?.total ?? (data?.hasMore ? (p.page + 1) * 48 : results.length),
        };
    },

    async fetchDetail(card) {
        try {
            const res = await proxyFetch(`${WYVERN_API_BASE}/characters/${card.id}`, {
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) return null;
            const c = await res.json();
            if (!c) return null;
            return {
                description: c.description || undefined,
                personality: c.personality || undefined,
                scenario: c.scenario || undefined,
                firstMessage: c.first_mes || undefined,
                exampleDialogs: c.mes_example || undefined,
                creatorNotes: c.creator_notes || undefined,
                alternateGreetings: Array.isArray(c.alternate_greetings)
                    ? c.alternate_greetings.filter(Boolean)
                    : [],
                hasLorebook: !!(c.lorebooks?.length > 0),
            };
        } catch (err) {
            console.error('[chub-search] Wyvern detail error:', err);
            return null;
        }
    },

    async importCard(card, detail) {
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
            extensions: { wyvern: { id: card.id } },
        };

        // Fetch avatar
        let avatarBlob = null;
        const raw = card._raw;
        const src = raw?.avatar_url || raw?.avatar;
        if (src) {
            try {
                const url = src.startsWith('http') ? src : `${WYVERN_IMAGE_BASE}/${src}/public`;
                avatarBlob = await proxyFetchBlob(url);
            } catch {
                /* ignore */
            }
        }

        await importViaJSON(v2, avatarBlob, 'avatar.webp');
    },
};
