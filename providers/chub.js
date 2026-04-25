// ──────────────────────────────────────────────
// Provider: ChubAI
// ──────────────────────────────────────────────
import { proxyFetchJSON, proxyFetchBlob, importViaJSON, getProxiedImageUrl, getSTHeaders } from './base.js';

const CHUB_GATEWAY = 'https://gateway.chub.ai';
const CHUB_API = 'https://api.chub.ai';
const CHUB_AVATARS = 'https://avatars.charhub.io';

const SORT_PRESETS = [
    { value: 'popular_week', sort: 'download_count', days: 7, special_mode: '' },
    { value: 'popular_month', sort: 'download_count', days: 30, special_mode: '' },
    { value: 'popular_all', sort: 'download_count', days: 0, special_mode: '' },
    { value: 'rated_week', sort: 'star_count', days: 7, special_mode: '' },
    { value: 'rated_all', sort: 'star_count', days: 0, special_mode: '' },
    { value: 'newest', sort: 'id', days: 30, special_mode: '' },
    { value: 'updated', sort: 'last_activity_at', days: 0, special_mode: '' },
    { value: 'recent_hits', sort: 'default', days: 0, special_mode: 'newcomer' },
    { value: 'random', sort: 'random', days: 0, special_mode: '' },
];

/** @type {import('./base.js').ProviderConfig} */
export const chubProvider = {
    id: 'chub',
    name: 'ChubAI',
    icon: '✦',
    siteName: 'Chub',
    defaultSort: 'popular_all',
    sortOptions: [
        { value: 'popular_all', label: 'Most Downloaded', group: 'Popular' },
        { value: 'popular_week', label: 'Hot This Week', group: 'Popular' },
        { value: 'popular_month', label: 'Hot This Month', group: 'Popular' },
        { value: 'rated_week', label: 'Top Rated (Week)', group: 'Quality' },
        { value: 'rated_all', label: 'Top Rated (All Time)', group: 'Quality' },
        { value: 'newest', label: 'Newest', group: 'Discovery' },
        { value: 'updated', label: 'Recently Updated', group: 'Discovery' },
        { value: 'recent_hits', label: 'Recent Hits', group: 'Discovery' },
        { value: 'random', label: 'Random', group: 'Discovery' },
    ],
    features: [
        { key: 'images', label: 'Image Gallery', icon: 'fa-images' },
        { key: 'lore', label: 'Lorebook', icon: 'fa-book' },
        { key: 'expressions', label: 'Expressions', icon: 'fa-face-smile' },
        { key: 'greetings', label: 'Alt Greetings', icon: 'fa-comments' },
    ],
    hasSortDirection: true,
    hasTokenFilters: true,
    extraToggles: [],
    nsfwAvailable: true,
    nsfwMode: 'free',

    getAvatarUrl(card) {
        return getProxiedImageUrl(`${CHUB_AVATARS}/avatars/${card.id}/avatar.webp`);
    },

    getExternalUrl(card) {
        return `https://chub.ai/characters/${card.id}`;
    },

    async search(p) {
        const preset = SORT_PRESETS.find((pr) => pr.value === p.sort) ?? SORT_PRESETS[0];
        const isSearching = p.query.trim().length > 0;

        const params = new URLSearchParams({
            search: p.query,
            first: '48',
            page: String(p.page),
            nsfw: String(p.nsfw),
            nsfl: String(p.nsfw),
            include_forks: 'true',
            venus: 'false',
            min_tokens: p.minTokens || '50',
        });

        if (isSearching) {
            if (preset.sort !== 'default') params.set('sort', preset.sort);
        } else {
            params.set('sort', preset.sort);
            if (preset.days > 0) params.set('max_days_ago', String(preset.days));
            if (preset.special_mode) params.set('special_mode', preset.special_mode);
        }

        if (p.sortAsc) params.set('asc', 'true');
        if (p.maxTokens) params.set('max_tokens', p.maxTokens);
        if (p.includeTags.length > 0) params.set('topics', p.includeTags.join(','));
        if (p.excludeTags.length > 0) params.set('excludetopics', p.excludeTags.join(','));
        if (p.features.images) params.set('require_images', 'true');
        if (p.features.lore) params.set('require_lore', 'true');
        if (p.features.expressions) params.set('require_expressions', 'true');
        if (p.features.greetings) params.set('require_alternate_greetings', 'true');

        // ChubAI's gateway API has permissive CORS headers — fetch directly
        let raw;
        try {
            const res = await fetch(`${CHUB_GATEWAY}/search?${params}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: '{}',
            });
            if (!res.ok) throw new Error(`Search failed: ${res.status}`);
            raw = await res.json();
        } catch (directErr) {
            // Fallback: use proxy via api.chub.ai
            console.warn('[chub-search] Direct gateway fetch failed, trying proxy:', directErr.message);
            raw = await proxyFetchJSON(`${CHUB_API}/search?${params}`, {
                headers: { Accept: 'application/json' },
            });
        }

        const data = raw?.data ?? raw;
        const nodes = data?.nodes ?? [];
        const hasMore = !!data?.cursor;
        const chubTotal = hasMore ? (p.page + 1) * 48 : (p.page - 1) * 48 + nodes.length;

        return {
            cards: nodes.map((n) => ({
                id: n.fullPath,
                name: n.name || 'Unnamed',
                creator: (n.fullPath || '').split('/')[0] || '',
                tagline: n.tagline || '',
                tags: n.topics || [],
                avatarUrl: getProxiedImageUrl(`${CHUB_AVATARS}/avatars/${n.fullPath}/avatar.webp`),
                stat1: n.starCount || 0,
                stat1Label: 'Downloads',
                stat1Icon: 'download',
                stat2: n.nChats || 0,
                stat2Label: 'Chats',
                stat2Icon: 'message',
                stat3: n.nTokens || 0,
                stat3Label: 'Tokens',
                stat3Icon: 'hash',
                nsfw: !!n.nsfw,
                externalUrl: `https://chub.ai/characters/${n.fullPath}`,
                _raw: n,
            })),
            totalCount: chubTotal,
        };
    },

    async fetchDetail(card) {
        try {
            // Use gateway.chub.ai from browser (CORS-friendly, bypasses Cloudflare)
            const nocache = Date.now();
            let raw;
            try {
                const res = await fetch(`${CHUB_GATEWAY}/api/characters/${encodeURI(card.id)}?full=true&nocache=${nocache}`, {
                    method: 'GET',
                    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
                });
                if (res.ok) {
                    raw = await res.json();
                }
            } catch (directErr) {
                console.warn('[chub-search] Direct gateway detail failed, trying proxy:', directErr.message);
            }

            // Fallback to proxy
            if (!raw) {
                raw = await proxyFetchJSON(
                    `${CHUB_API}/api/characters/${encodeURI(card.id)}?full=true&nocache=${nocache}`,
                    { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } },
                );
            }

            const node = raw?.data?.node ?? raw?.node;
            if (!node) return null;
            const def = node.definition || {};
            return {
                description: def.personality || undefined,
                personality: def.tavern_personality || undefined,
                scenario: def.scenario || undefined,
                firstMessage: def.first_message || undefined,
                exampleDialogs: def.example_dialogs || undefined,
                alternateGreetings: def.alternate_greetings || [],
                creatorNotes: def.description || undefined,
                hasLorebook: !!def.embedded_lorebook,
                _embeddedLorebook: def.embedded_lorebook || undefined,
            };
        } catch (err) {
            console.error('[chub-search] Detail fetch error:', err);
            return null;
        }
    },

    async importCard(card, detail) {
        // Strategy 1: Try to download the full PNG character card from Chub CDN
        // This PNG already has V2 JSON embedded — upload directly to ST
        try {
            const pngBlob = await proxyFetchBlob(
                `${CHUB_AVATARS}/avatars/${encodeURI(card.id)}/chara_card_v2.png`,
            );
            if (pngBlob && pngBlob.size > 1000) {
                const formData = new FormData();
                formData.append('avatar', pngBlob, 'character.png');
                formData.append('file_type', 'png');

                const { getSTHeaders } = await import('./base.js');
                const stHeaders = getSTHeaders();
                delete stHeaders['Content-Type'];

                const res = await fetch('/api/characters/import', {
                    method: 'POST',
                    headers: stHeaders,
                    body: formData,
                });

                if (res.ok) {
                    // Refresh character list
                    try {
                        const ctx = SillyTavern.getContext();
                        if (typeof ctx.getCharacters === 'function') {
                            await ctx.getCharacters();
                        }
                    } catch { /* ignore */ }
                    return;
                }
                console.warn('[chub-search] Direct PNG import failed, falling back to JSON');
            }
        } catch (pngErr) {
            console.warn('[chub-search] PNG card download failed:', pngErr.message);
        }

        // Strategy 2: Build from API data + avatar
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
            character_book: cardDetail?._embeddedLorebook || undefined,
            extensions: { chub: { id: card.id } },
        };

        // Fetch avatar image
        let avatarBlob = null;
        try {
            avatarBlob = await proxyFetchBlob(`${CHUB_AVATARS}/avatars/${encodeURI(card.id)}/avatar.webp`);
        } catch {
            /* no avatar */
        }

        await importViaJSON(v2, avatarBlob, 'avatar.png');
    },
};
