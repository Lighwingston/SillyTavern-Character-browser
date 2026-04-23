// ──────────────────────────────────────────────
// Character Browser — SillyTavern Extension
// Multi-provider character card browser & importer
// Ported from marinara-engine's BotBrowserView
// ──────────────────────────────────────────────

import { fmtNum } from './providers/base.js';
import { chubProvider } from './providers/chub.js';
import { jannyProvider } from './providers/janny.js';
import { chartavernProvider, setCTCookie, clearCTCookie, hasCTSession } from './providers/chartavern.js';
import { pygmalionProvider, pygmalionLogin, pygmalionLogout, hasPygmalionSession, setPygmalionToken } from './providers/pygmalion.js';
import { wyvernProvider } from './providers/wyvern.js';

const EXTENSION_NAME = 'chub-search';
const ALL_PROVIDERS = [chubProvider, jannyProvider, chartavernProvider, pygmalionProvider, wyvernProvider];

// ════════════════════════════════════════════════
// State
// ════════════════════════════════════════════════

let state = {
    sourceId: 'chub',
    query: '',
    sort: '',
    sortAsc: false,
    page: 1,
    nsfw: false,
    includeTags: [],
    excludeTags: [],
    tagSearch: '',
    showTagPanel: false,
    showFiltersPanel: false,
    minTokens: '',
    maxTokens: '',
    features: {},
    extraToggles: {},
    results: [],
    totalCount: 0,
    loading: false,
    error: null,
    selectedCard: null,
    detail: null,
    detailLoading: false,
    importing: false,
    availableTags: [],
    pygLoggedIn: false,
    ctLoggedIn: false,
    loginLoading: false,
    showLoginModal: false,
    sourceOpen: false,
};

function getProvider(id) {
    return ALL_PROVIDERS.find((p) => p.id === id) ?? chubProvider;
}

function getCurrentProvider() {
    return getProvider(state.sourceId);
}

// ════════════════════════════════════════════════
// Persistence (localStorage)
// ════════════════════════════════════════════════

const STORAGE_KEY = 'cb-browser-persist';

function loadPersist() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    return { nsfw: {}, logins: {} };
}

function savePersist(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch { /* ignore */ }
}

function getPersistNsfw(sourceId) {
    return loadPersist().nsfw[sourceId] ?? false;
}

function setPersistNsfw(sourceId, value) {
    const data = loadPersist();
    data.nsfw[sourceId] = value;
    savePersist(data);
}

function getPersistLogin(sourceId) {
    return loadPersist().logins[sourceId] ?? false;
}

function setPersistLogin(sourceId, value) {
    const data = loadPersist();
    data.logins[sourceId] = value;
    savePersist(data);
}

// ════════════════════════════════════════════════
// Search timer
// ════════════════════════════════════════════════

let searchTimer = null;

function scheduleSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(doSearch, state.query ? 400 : 0);
}

async function doSearch() {
    const provider = getCurrentProvider();
    state.loading = true;
    state.error = null;
    renderMain();

    try {
        const result = await provider.search({
            query: state.query,
            page: state.page,
            sort: state.sort,
            nsfw: state.nsfw,
            includeTags: state.includeTags,
            excludeTags: state.excludeTags,
            sortAsc: state.sortAsc,
            minTokens: state.minTokens,
            maxTokens: state.maxTokens,
            features: state.features,
            extraToggles: state.extraToggles,
        });

        state.results = result.cards;
        state.totalCount = result.totalCount;

        // Merge tags
        const allTags = new Set(state.availableTags);
        for (const card of state.results) {
            if (card.tags) for (const t of card.tags) allTags.add(t);
        }
        state.availableTags = Array.from(allTags).sort((a, b) => a.localeCompare(b));
    } catch (err) {
        state.error = err instanceof Error ? err.message : 'Search failed';
        state.results = [];
    } finally {
        state.loading = false;
        renderMain();
        renderTagSidebar();
    }
}

// ════════════════════════════════════════════════
// Stat icon mapping
// ════════════════════════════════════════════════

const STAT_ICON_MAP = {
    star: 'fa-star',
    download: 'fa-download',
    heart: 'fa-heart',
    eye: 'fa-eye',
    message: 'fa-comment',
    hash: 'fa-hashtag',
};

// ════════════════════════════════════════════════
// Render functions
// ════════════════════════════════════════════════

function renderAll() {
    renderHeader();
    renderToolbar();
    renderFiltersPanel();
    renderTagSidebar();
    renderMain();
}

function renderHeader() {
    const provider = getCurrentProvider();
    const $h = $('#cb-header');
    if (!$h.length) return;

    let authHtml = '';
    if (state.sourceId === 'pygmalion' && state.pygLoggedIn) {
        authHtml = '<span class="cb-auth-indicator"><i class="fa-solid fa-circle-check"></i> Logged in</span>';
    }
    if (state.sourceId === 'chartavern' && state.ctLoggedIn) {
        authHtml = '<span class="cb-auth-indicator"><i class="fa-solid fa-circle-check"></i> Session active</span>';
    }

    let provDropdown = '';
    if (state.sourceOpen) {
        provDropdown = '<div class="cb-provider-dropdown">';
        for (const p of ALL_PROVIDERS) {
            provDropdown += `<button data-provider="${p.id}" class="${p.id === state.sourceId ? 'active' : ''}">
                <span class="cb-prov-icon">${p.icon}</span>
                <span>${p.name}</span>
                ${p.id === state.sourceId ? '<span style="margin-left:auto;font-size:10px">✓</span>' : ''}
            </button>`;
        }
        provDropdown += '</div>';
    }

    $h.html(`
        <button class="cb-back-btn" id="cb-close"><i class="fa-solid fa-arrow-left"></i> Close</button>
        <h2>Character Browser</h2>
        <div class="cb-provider-wrap">
            <button class="cb-provider-btn" id="cb-provider-toggle">
                <span>${provider.icon}</span>
                <span>${provider.name}</span>
                <i class="fa-solid fa-chevron-down" style="font-size:9px;transition:transform 0.2s;${state.sourceOpen ? 'transform:rotate(180deg)' : ''}"></i>
            </button>
            ${provDropdown}
        </div>
        ${authHtml}
    `);
}

function renderToolbar() {
    const provider = getCurrentProvider();
    const $tb = $('#cb-toolbar');
    if (!$tb.length) return;

    // Sort options
    let sortHtml = '<select id="cb-sort-select">';
    const groups = {};
    for (const opt of provider.sortOptions) {
        const g = opt.group || '__default__';
        if (!groups[g]) groups[g] = [];
        groups[g].push(opt);
    }
    for (const [groupName, opts] of Object.entries(groups)) {
        if (groupName !== '__default__') sortHtml += `<optgroup label="${groupName}">`;
        for (const opt of opts) {
            sortHtml += `<option value="${opt.value}" ${opt.value === state.sort ? 'selected' : ''}>${opt.label}</option>`;
        }
        if (groupName !== '__default__') sortHtml += '</optgroup>';
    }
    sortHtml += '</select>';

    // Sort direction
    let sortDirHtml = '';
    if (provider.hasSortDirection) {
        sortDirHtml = `<button class="cb-sort-dir-btn" id="cb-sort-dir" title="${state.sortAsc ? 'Ascending' : 'Descending'}">
            <i class="fa-solid ${state.sortAsc ? 'fa-arrow-up' : 'fa-arrow-down'}"></i>
        </button>`;
    }

    // Tag count badge
    const tagCount = state.includeTags.length + state.excludeTags.length;
    const tagBadge = tagCount > 0 ? `<span class="cb-badge">${tagCount}</span>` : '';

    // Filter count badge
    const featureCount =
        provider.features.filter((f) => state.features[f.key]).length +
        provider.extraToggles.filter((t) => state.extraToggles[t.key]).length;
    const filterBadge = featureCount > 0 ? `<span class="cb-badge">${featureCount}</span>` : '';

    // Show filters button?
    const hasFilters = provider.features.length > 0 || provider.hasSortDirection || provider.hasTokenFilters || provider.extraToggles.length > 0;

    // NSFW toggle
    const isLoginProvider = provider.nsfwMode === 'login';
    const isLoggedIn = (state.sourceId === 'pygmalion' && state.pygLoggedIn) || (state.sourceId === 'chartavern' && state.ctLoggedIn);
    const nsfwGreyed = isLoginProvider && isLoggedIn;
    const effectiveNsfwAvailable = provider.nsfwMode === 'free' || (provider.nsfwMode === 'login' && isLoggedIn);

    let nsfwClass = 'cb-nsfw-label';
    if (nsfwGreyed) nsfwClass += ' greyed';
    else if (!effectiveNsfwAvailable) nsfwClass += ' disabled';

    const nsfwChecked = nsfwGreyed ? true : state.nsfw;
    const nsfwDisabled = nsfwGreyed || !effectiveNsfwAvailable;

    let nsfwExtraHtml = '';
    if (!nsfwGreyed && isLoginProvider && !effectiveNsfwAvailable) {
        nsfwExtraHtml = ' <i class="fa-solid fa-right-to-bracket" style="font-size:10px;opacity:0.7"></i>';
    }
    if (nsfwGreyed) {
        nsfwExtraHtml = ' <span style="font-size:10px;opacity:0.6">(account)</span>';
    }

    // Auth buttons
    let authHtml = '';
    if (provider.nsfwMode === 'login') {
        if (isLoggedIn) {
            authHtml = `
                <span class="cb-auth-info"><i class="fa-solid fa-circle-check"></i> NSFW depends on your account settings</span>
                <button class="cb-logout-btn" id="cb-logout"><i class="fa-solid fa-right-from-bracket"></i> Logout</button>
            `;
        } else {
            authHtml = `<button class="cb-login-btn" id="cb-show-login"><i class="fa-solid fa-right-to-bracket"></i> Login for NSFW</button>`;
        }
    }

    $tb.html(`
        <div class="cb-search-wrap">
            <i class="fa-solid fa-search"></i>
            <input type="text" id="cb-search-input" placeholder="Search characters..." value="${escHtml(state.query)}">
            ${state.query ? '<button class="cb-clear-search" id="cb-clear-search"><i class="fa-solid fa-xmark"></i></button>' : ''}
        </div>
        ${sortHtml}
        ${sortDirHtml}
        <button class="cb-toolbar-btn ${state.showTagPanel || tagCount > 0 ? 'active' : ''}" id="cb-toggle-tags">
            <i class="fa-solid fa-tags"></i> Tags ${tagBadge}
        </button>
        ${hasFilters ? `<button class="cb-toolbar-btn ${state.showFiltersPanel || featureCount > 0 ? 'active' : ''}" id="cb-toggle-filters">
            <i class="fa-solid fa-sliders"></i> Filters ${filterBadge}
        </button>` : ''}
        <label class="${nsfwClass}" id="cb-nsfw-label">
            <input type="checkbox" id="cb-nsfw-check" ${nsfwChecked ? 'checked' : ''} ${nsfwDisabled ? 'disabled' : ''}>
            NSFW${nsfwExtraHtml}
        </label>
        ${authHtml}
    `);
}

function renderFiltersPanel() {
    const provider = getCurrentProvider();
    const $fp = $('#cb-filters-panel');
    if (!$fp.length) return;

    if (!state.showFiltersPanel) {
        $fp.addClass('hidden');
        return;
    }
    $fp.removeClass('hidden');

    let html = '';

    // Token filters
    if (provider.hasTokenFilters) {
        html += `
            <div class="cb-filter-group">
                <label>Min Tokens</label>
                <input type="number" id="cb-min-tokens" value="${escHtml(state.minTokens)}" placeholder="0" min="0">
            </div>
            <div class="cb-filter-group">
                <label>Max Tokens</label>
                <input type="number" id="cb-max-tokens" value="${escHtml(state.maxTokens)}" placeholder="∞" min="0">
            </div>
        `;
    }

    // Feature toggles
    for (const f of provider.features) {
        html += `<button class="cb-feature-toggle ${state.features[f.key] ? 'active' : ''}" data-feature="${f.key}">
            <i class="fa-solid ${f.icon}"></i> ${f.label}
        </button>`;
    }

    // Extra toggles
    for (const t of provider.extraToggles) {
        html += `<button class="cb-feature-toggle ${state.extraToggles[t.key] ? 'active' : ''}" data-extra="${t.key}">
            <i class="fa-solid ${t.icon}"></i> ${t.label}
        </button>`;
    }

    $fp.html(html);
}

function renderTagSidebar() {
    const $sidebar = $('#cb-tag-sidebar');
    if (!$sidebar.length) return;

    if (!state.showTagPanel) {
        $sidebar.addClass('hidden');
        return;
    }
    $sidebar.removeClass('hidden');

    const hasTags = state.includeTags.length > 0 || state.excludeTags.length > 0;

    let activeTagsHtml = '';
    if (hasTags) {
        activeTagsHtml = '<div class="cb-active-tags">';
        for (const tag of state.includeTags) {
            activeTagsHtml += `<span class="cb-tag-pill include" data-tag="${escHtml(tag)}">+ ${escHtml(tag)}</span>`;
        }
        for (const tag of state.excludeTags) {
            activeTagsHtml += `<span class="cb-tag-pill exclude" data-tag="${escHtml(tag)}">− ${escHtml(tag)}</span>`;
        }
        activeTagsHtml += '</div>';
    }

    // Filter tags by search
    let filteredTags = state.availableTags;
    if (state.tagSearch.trim()) {
        const q = state.tagSearch.toLowerCase();
        filteredTags = filteredTags.filter((t) => t.toLowerCase().includes(q));
    }

    // Custom tag button
    const canAddCustom = state.tagSearch.trim().length >= 2 && !state.includeTags.includes(state.tagSearch.trim().toLowerCase());
    let customBtnsHtml = '';
    if (canAddCustom) {
        const custom = escHtml(state.tagSearch.trim().toLowerCase());
        customBtnsHtml = `<div class="cb-custom-tag-btns">
            <button class="cb-add-tag-btn" data-custom-tag="${custom}">+ Add <strong>${custom}</strong> as filter</button>
            <button class="cb-block-tag-btn" data-custom-block="${custom}">− Block <strong>${custom}</strong> from results</button>
        </div>`;
    }

    // Tag list
    let tagListHtml = '';
    if (filteredTags.length === 0 && !canAddCustom) {
        tagListHtml = `<div class="cb-tag-empty">${state.availableTags.length === 0 ? 'Tags will appear after searching' : 'No tags match filter'}</div>`;
    } else {
        for (const tag of filteredTags) {
            const isInc = state.includeTags.includes(tag);
            const isExc = state.excludeTags.includes(tag);
            tagListHtml += `<div class="cb-tag-item">
                <span class="cb-tag-inc ${isInc ? 'active' : ''}" data-tag-inc="${escHtml(tag)}">${isInc ? '✓' : ''}</span>
                <span class="cb-tag-name">${escHtml(tag)}</span>
                <span class="cb-tag-exc ${isExc ? 'active' : ''}" data-tag-exc="${escHtml(tag)}">−</span>
            </div>`;
        }
    }

    $sidebar.html(`
        <div class="cb-tag-header">
            <span><i class="fa-solid fa-tags"></i> Tags</span>
            <div class="cb-tag-actions">
                ${hasTags ? '<button class="cb-clear-tags" id="cb-clear-all-tags">Clear</button>' : ''}
                <button id="cb-close-tags"><i class="fa-solid fa-xmark"></i></button>
            </div>
        </div>
        <input type="text" id="cb-tag-search" placeholder="Search tags..." value="${escHtml(state.tagSearch)}">
        ${activeTagsHtml}
        ${customBtnsHtml}
        <div class="cb-tag-list">${tagListHtml}</div>
    `);
}

function renderMain() {
    const $main = $('#cb-main');
    if (!$main.length) return;

    if (state.selectedCard) {
        renderDetailView($main);
        return;
    }

    if (state.loading) {
        $main.html('<div class="cb-loading"><i class="fa-solid fa-spinner fa-spin"></i><span>Searching...</span></div>');
        return;
    }

    if (state.error) {
        $main.html(`<div class="cb-error"><i class="fa-solid fa-triangle-exclamation"></i><span>${escHtml(state.error)}</span></div>`);
        return;
    }

    if (state.results.length === 0) {
        $main.html('<div class="cb-empty"><i class="fa-solid fa-ghost" style="font-size:32px"></i><span>No characters found</span></div>');
        return;
    }

    // Card grid
    let html = '<div class="cb-grid">';
    for (const card of state.results) {
        const stat1Icon = STAT_ICON_MAP[card.stat1Icon] || 'fa-hashtag';
        const stat2Icon = STAT_ICON_MAP[card.stat2Icon] || 'fa-hashtag';
        const stat3Icon = STAT_ICON_MAP[card.stat3Icon] || 'fa-hashtag';

        let statsHtml = '';
        if (card.stat1Label) statsHtml += `<span class="cb-card-stat"><i class="fa-solid ${stat1Icon}"></i>${fmtNum(card.stat1)}</span>`;
        if (card.stat2Label) statsHtml += `<span class="cb-card-stat"><i class="fa-solid ${stat2Icon}"></i>${fmtNum(card.stat2)}</span>`;
        if (card.stat3Label) statsHtml += `<span class="cb-card-stat"><i class="fa-solid ${stat3Icon}"></i>${fmtNum(card.stat3)}</span>`;

        html += `<div class="cb-card" data-card-id="${escHtml(card.id)}">
            ${card.avatarUrl
                ? `<img class="cb-card-avatar" src="${escHtml(card.avatarUrl)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" alt="">
                   <div class="cb-card-avatar-placeholder" style="display:none"><i class="fa-solid fa-user"></i></div>`
                : '<div class="cb-card-avatar-placeholder"><i class="fa-solid fa-user"></i></div>'
            }
            ${card.nsfw ? '<span class="cb-card-nsfw">NSFW</span>' : ''}
            <div class="cb-card-info">
                <p class="cb-card-name">${escHtml(card.name)}</p>
                <p class="cb-card-creator">by ${escHtml(card.creator)}</p>
                <p class="cb-card-tagline">${escHtml(card.tagline)}</p>
                <div class="cb-card-stats">${statsHtml}</div>
            </div>
        </div>`;
    }
    html += '</div>';

    // Pagination
    const provider = getCurrentProvider();
    const perPage = state.sourceId === 'chub' ? 48 : state.sourceId === 'janny' ? 80 : state.sourceId === 'chartavern' ? 60 : 48;
    const totalPages = Math.max(1, Math.ceil(state.totalCount / perPage));

    html += `<div class="cb-pagination">
        <button id="cb-prev-page" ${state.page <= 1 ? 'disabled' : ''}><i class="fa-solid fa-chevron-left"></i> Prev</button>
        <span class="cb-page-info">Page ${state.page} of ${totalPages}</span>
        <button id="cb-next-page" ${state.page >= totalPages ? 'disabled' : ''}>Next <i class="fa-solid fa-chevron-right"></i></button>
    </div>`;

    $main.html(html);
}

function renderDetailView($main) {
    const card = state.selectedCard;
    const detail = state.detail;
    const provider = getCurrentProvider();

    if (state.detailLoading) {
        $main.html(`
            <div id="cb-detail">
                <button class="cb-back-btn" id="cb-detail-back"><i class="fa-solid fa-arrow-left"></i> Back to results</button>
                <div class="cb-loading"><i class="fa-solid fa-spinner fa-spin"></i><span>Loading details...</span></div>
            </div>
        `);
        return;
    }

    // Stats
    const stat1Icon = STAT_ICON_MAP[card.stat1Icon] || 'fa-hashtag';
    const stat2Icon = STAT_ICON_MAP[card.stat2Icon] || 'fa-hashtag';
    const stat3Icon = STAT_ICON_MAP[card.stat3Icon] || 'fa-hashtag';

    let statsHtml = '';
    if (card.stat1Label) statsHtml += `<span class="cb-detail-stat"><i class="fa-solid ${stat1Icon}"></i> ${fmtNum(card.stat1)} ${card.stat1Label}</span>`;
    if (card.stat2Label) statsHtml += `<span class="cb-detail-stat"><i class="fa-solid ${stat2Icon}"></i> ${fmtNum(card.stat2)} ${card.stat2Label}</span>`;
    if (card.stat3Label) statsHtml += `<span class="cb-detail-stat"><i class="fa-solid ${stat3Icon}"></i> ${fmtNum(card.stat3)} ${card.stat3Label}</span>`;

    // Tags
    let tagsHtml = '';
    if (card.tags && card.tags.length > 0) {
        for (const t of card.tags) {
            const isNsfw = t.toLowerCase() === 'nsfw' || t.toLowerCase() === 'nsfl';
            tagsHtml += `<span class="cb-detail-tag ${isNsfw ? 'nsfw-tag' : ''}">${escHtml(t)}</span>`;
        }
    }

    // Detail sections
    let sectionsHtml = '';
    const sections = [];

    if (detail?.creatorNotes) sections.push({ title: 'Creator Notes', content: detail.creatorNotes });
    if (detail?.description) sections.push({ title: 'Description', content: detail.description });
    if (detail?.personality) sections.push({ title: 'Personality', content: detail.personality });
    if (detail?.scenario) sections.push({ title: 'Scenario', content: detail.scenario });
    if (detail?.firstMessage) sections.push({ title: 'First Message', content: detail.firstMessage });
    if (detail?.exampleDialogs) sections.push({ title: 'Example Dialogs', content: detail.exampleDialogs });
    if (detail?.alternateGreetings && detail.alternateGreetings.length > 0) {
        sections.push({
            title: `Alternate Greetings (${detail.alternateGreetings.length})`,
            content: detail.alternateGreetings.map((g, i) => `[Greeting ${i + 1}]\n${g}`).join('\n\n'),
        });
    }

    if (sections.length > 0) {
        sectionsHtml = '<div class="cb-detail-sections">';
        for (let i = 0; i < sections.length; i++) {
            const s = sections[i];
            const collapsed = i > 2; // collapse after 3rd section by default
            sectionsHtml += `<div class="cb-detail-section">
                <div class="cb-detail-section-header ${collapsed ? 'collapsed' : ''}" data-section="${i}">
                    <span>${escHtml(s.title)}</span>
                    <i class="fa-solid fa-chevron-down"></i>
                </div>
                <div class="cb-detail-section-body ${collapsed ? 'collapsed' : ''}" data-section-body="${i}">${escHtml(s.content)}</div>
            </div>`;
        }
        sectionsHtml += '</div>';
    } else if (!state.detailLoading) {
        sectionsHtml = '<div class="cb-empty" style="padding:20px"><i class="fa-solid fa-circle-info"></i> No detailed character data available</div>';
    }

    const importBtnText = state.importing
        ? '<i class="fa-solid fa-spinner fa-spin"></i> Importing...'
        : '<i class="fa-solid fa-download"></i> Import Character';

    $main.html(`
        <div id="cb-detail">
            <button class="cb-back-btn" id="cb-detail-back" style="margin-bottom:12px"><i class="fa-solid fa-arrow-left"></i> Back to results</button>
            <div class="cb-detail-header">
                ${card.avatarUrl
                    ? `<img class="cb-detail-avatar" src="${escHtml(card.avatarUrl)}" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" alt="">
                       <div class="cb-detail-avatar-placeholder" style="display:none"><i class="fa-solid fa-user"></i></div>`
                    : '<div class="cb-detail-avatar-placeholder"><i class="fa-solid fa-user"></i></div>'
                }
                <div class="cb-detail-info">
                    <h3 class="cb-detail-name">${escHtml(card.name)}${card.nsfw ? ' <span class="cb-card-nsfw">NSFW</span>' : ''}</h3>
                    <p class="cb-detail-creator">by ${escHtml(card.creator)}</p>
                    <p class="cb-detail-tagline">${escHtml(card.tagline)}</p>
                    <div class="cb-detail-stats">${statsHtml}</div>
                    <div class="cb-detail-tags">${tagsHtml}</div>
                    <div class="cb-detail-actions">
                        <button class="cb-import-btn" id="cb-import" ${state.importing ? 'disabled' : ''}>${importBtnText}</button>
                        <a class="cb-external-link" href="${escHtml(card.externalUrl)}" target="_blank" rel="noopener">
                            <i class="fa-solid fa-external-link-alt"></i> Open on ${escHtml(provider.siteName)}
                        </a>
                    </div>
                </div>
            </div>
            ${sectionsHtml}
        </div>
    `);
}

function renderLoginModal() {
    // Remove existing
    $('#cb-login-modal-overlay').remove();

    if (!state.showLoginModal) return;

    const provider = getCurrentProvider();
    let modalHtml = '';

    if (state.sourceId === 'pygmalion') {
        modalHtml = `
            <div class="cb-login-modal-overlay" id="cb-login-modal-overlay">
                <div class="cb-login-modal">
                    <h3><i class="fa-solid fa-key"></i> Login to ${escHtml(provider.name)}</h3>
                    <label>Username / Email</label>
                    <input type="text" id="cb-login-user" placeholder="Enter username or email">
                    <label>Password</label>
                    <input type="password" id="cb-login-pass" placeholder="Enter password">
                    <div class="cb-modal-actions">
                        <button class="cb-modal-cancel" id="cb-login-cancel">Cancel</button>
                        <button class="cb-modal-submit" id="cb-login-submit" ${state.loginLoading ? 'disabled' : ''}>${state.loginLoading ? 'Logging in...' : 'Login'}</button>
                    </div>
                </div>
            </div>
        `;
    } else if (state.sourceId === 'chartavern') {
        modalHtml = `
            <div class="cb-login-modal-overlay" id="cb-login-modal-overlay">
                <div class="cb-login-modal">
                    <h3><i class="fa-solid fa-cookie"></i> CharacterTavern Session</h3>
                    <div class="cb-modal-hint">
                        To access NSFW content, paste your CharacterTavern session cookie below.
                        <br>1. Log in to character-tavern.com in your browser
                        <br>2. Open DevTools (F12) → Application → Cookies
                        <br>3. Copy the value of the "session" cookie
                    </div>
                    <label>Session Cookie</label>
                    <textarea id="cb-login-cookie" placeholder="Paste session cookie value here..."></textarea>
                    <div class="cb-modal-actions">
                        <button class="cb-modal-cancel" id="cb-login-cancel">Cancel</button>
                        <button class="cb-modal-submit" id="cb-login-submit" ${state.loginLoading ? 'disabled' : ''}>${state.loginLoading ? 'Validating...' : 'Set Cookie'}</button>
                    </div>
                </div>
            </div>
        `;
    }

    if (modalHtml) {
        $('body').append(modalHtml);
    }
}

// ════════════════════════════════════════════════
// Event handlers
// ════════════════════════════════════════════════

function bindEvents() {
    const $overlay = $('#cb-overlay');

    // Close browser
    $overlay.on('click', '#cb-close', () => closeBrowser());

    // Provider toggle
    $overlay.on('click', '#cb-provider-toggle', (e) => {
        e.stopPropagation();
        state.sourceOpen = !state.sourceOpen;
        renderHeader();
    });

    // Provider select
    $overlay.on('click', '.cb-provider-dropdown button', function () {
        const newId = $(this).data('provider');
        switchProvider(newId);
    });

    // Close provider dropdown on outside click
    $overlay.on('click', function (e) {
        if (state.sourceOpen && !$(e.target).closest('.cb-provider-wrap').length) {
            state.sourceOpen = false;
            renderHeader();
        }
    });

    // Search input
    $overlay.on('input', '#cb-search-input', function () {
        state.query = $(this).val();
        state.page = 1;
        scheduleSearch();
    });

    $overlay.on('click', '#cb-clear-search', () => {
        state.query = '';
        state.page = 1;
        renderToolbar();
        scheduleSearch();
    });

    // Sort
    $overlay.on('change', '#cb-sort-select', function () {
        state.sort = $(this).val();
        state.page = 1;
        scheduleSearch();
    });

    // Sort direction
    $overlay.on('click', '#cb-sort-dir', () => {
        state.sortAsc = !state.sortAsc;
        state.page = 1;
        renderToolbar();
        scheduleSearch();
    });

    // Tags toggle
    $overlay.on('click', '#cb-toggle-tags', () => {
        state.showTagPanel = !state.showTagPanel;
        renderToolbar();
        renderTagSidebar();
    });

    // Filters toggle
    $overlay.on('click', '#cb-toggle-filters', () => {
        state.showFiltersPanel = !state.showFiltersPanel;
        renderToolbar();
        renderFiltersPanel();
    });

    // NSFW
    $overlay.on('click', '#cb-nsfw-label', function (e) {
        const provider = getCurrentProvider();
        const isLoggedIn = (state.sourceId === 'pygmalion' && state.pygLoggedIn) || (state.sourceId === 'chartavern' && state.ctLoggedIn);
        const nsfwGreyed = provider.nsfwMode === 'login' && isLoggedIn;
        const effectiveAvail = provider.nsfwMode === 'free' || (provider.nsfwMode === 'login' && isLoggedIn);

        if (nsfwGreyed) {
            e.preventDefault();
            return;
        }

        if (!effectiveAvail) {
            e.preventDefault();
            if (provider.nsfwMode === 'wyvern') {
                toastr.info('Use the "Popular NSFW" sort option to browse NSFW content on Wyvern.');
            } else if (provider.nsfwMode === 'login') {
                state.showLoginModal = true;
                renderLoginModal();
            }
        }
    });

    $overlay.on('change', '#cb-nsfw-check', function () {
        state.nsfw = $(this).is(':checked');
        setPersistNsfw(state.sourceId, state.nsfw);
        state.page = 1;
        scheduleSearch();
    });

    // Card click
    $overlay.on('click', '.cb-card', function () {
        const cardId = $(this).data('card-id');
        const card = state.results.find((c) => c.id === String(cardId));
        if (card) openDetail(card);
    });

    // Pagination
    $overlay.on('click', '#cb-prev-page', () => {
        if (state.page > 1) {
            state.page--;
            scheduleSearch();
            $('#cb-main').scrollTop(0);
        }
    });

    $overlay.on('click', '#cb-next-page', () => {
        state.page++;
        scheduleSearch();
        $('#cb-main').scrollTop(0);
    });

    // Detail back
    $overlay.on('click', '#cb-detail-back', () => {
        state.selectedCard = null;
        state.detail = null;
        renderMain();
    });

    // Import
    $overlay.on('click', '#cb-import', () => handleImport());

    // Detail section toggle
    $overlay.on('click', '.cb-detail-section-header', function () {
        const idx = $(this).data('section');
        $(this).toggleClass('collapsed');
        $(`[data-section-body="${idx}"]`).toggleClass('collapsed');
    });

    // ── Tags ──
    $overlay.on('click', '#cb-close-tags', () => {
        state.showTagPanel = false;
        renderToolbar();
        renderTagSidebar();
    });

    $overlay.on('click', '#cb-clear-all-tags', () => {
        state.includeTags = [];
        state.excludeTags = [];
        state.page = 1;
        renderTagSidebar();
        renderToolbar();
        scheduleSearch();
    });

    $overlay.on('input', '#cb-tag-search', function () {
        state.tagSearch = $(this).val();
        renderTagSidebar();
    });

    $overlay.on('keydown', '#cb-tag-search', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            addCustomTag();
        }
    });

    $overlay.on('click', '[data-tag-inc]', function () {
        const tag = $(this).data('tag-inc');
        toggleIncludeTag(tag);
    });

    $overlay.on('click', '[data-tag-exc]', function () {
        const tag = $(this).data('tag-exc');
        toggleExcludeTag(tag);
    });

    $overlay.on('click', '.cb-tag-pill.include', function () {
        toggleIncludeTag($(this).data('tag'));
    });

    $overlay.on('click', '.cb-tag-pill.exclude', function () {
        toggleExcludeTag($(this).data('tag'));
    });

    $overlay.on('click', '[data-custom-tag]', function () {
        addCustomTag();
    });

    $overlay.on('click', '[data-custom-block]', function () {
        const custom = state.tagSearch.trim().toLowerCase();
        if (custom.length >= 2 && !state.excludeTags.includes(custom)) {
            state.excludeTags.push(custom);
            state.includeTags = state.includeTags.filter((t) => t !== custom);
            state.tagSearch = '';
            state.page = 1;
            renderTagSidebar();
            renderToolbar();
            scheduleSearch();
        }
    });

    // ── Filters ──
    $overlay.on('change', '#cb-min-tokens', function () {
        state.minTokens = $(this).val();
        state.page = 1;
        scheduleSearch();
    });

    $overlay.on('change', '#cb-max-tokens', function () {
        state.maxTokens = $(this).val();
        state.page = 1;
        scheduleSearch();
    });

    $overlay.on('click', '[data-feature]', function () {
        const key = $(this).data('feature');
        state.features[key] = !state.features[key];
        state.page = 1;
        renderFiltersPanel();
        renderToolbar();
        scheduleSearch();
    });

    $overlay.on('click', '[data-extra]', function () {
        const key = $(this).data('extra');
        state.extraToggles[key] = !state.extraToggles[key];
        state.page = 1;
        renderFiltersPanel();
        renderToolbar();
        scheduleSearch();
    });

    // ── Auth ──
    $overlay.on('click', '#cb-show-login', () => {
        state.showLoginModal = true;
        renderLoginModal();
    });

    $overlay.on('click', '#cb-logout', () => handleLogout());

    // Login modal events (bound on body since modal is appended there)
    $(document).on('click', '#cb-login-cancel', () => {
        state.showLoginModal = false;
        renderLoginModal();
    });

    $(document).on('click', '#cb-login-modal-overlay', function (e) {
        if ($(e.target).is('#cb-login-modal-overlay')) {
            state.showLoginModal = false;
            renderLoginModal();
        }
    });

    $(document).on('click', '#cb-login-submit', () => handleLoginSubmit());

    $(document).on('keydown', '#cb-login-user, #cb-login-pass, #cb-login-cookie', function (e) {
        if (e.key === 'Enter') handleLoginSubmit();
    });
}

// ════════════════════════════════════════════════
// Actions
// ════════════════════════════════════════════════

function switchProvider(newId) {
    const newProv = getProvider(newId);
    state.sourceId = newId;
    state.sourceOpen = false;
    state.query = '';
    state.sort = newProv.defaultSort;
    state.sortAsc = false;
    state.page = 1;
    state.nsfw = getPersistNsfw(newId);
    state.includeTags = [];
    state.excludeTags = [];
    state.tagSearch = '';
    state.availableTags = [];
    state.showTagPanel = false;
    state.showFiltersPanel = false;
    state.minTokens = '';
    state.maxTokens = '';
    state.features = {};
    state.extraToggles = {};
    state.results = [];
    state.totalCount = 0;
    state.error = null;
    state.selectedCard = null;
    state.detail = null;
    state.showLoginModal = false;
    renderAll();
    scheduleSearch();
}

function toggleIncludeTag(tag) {
    if (state.includeTags.includes(tag)) {
        state.includeTags = state.includeTags.filter((t) => t !== tag);
    } else {
        state.includeTags.push(tag);
    }
    state.excludeTags = state.excludeTags.filter((t) => t !== tag);
    state.page = 1;
    renderTagSidebar();
    renderToolbar();
    scheduleSearch();
}

function toggleExcludeTag(tag) {
    if (state.excludeTags.includes(tag)) {
        state.excludeTags = state.excludeTags.filter((t) => t !== tag);
    } else {
        state.excludeTags.push(tag);
    }
    state.includeTags = state.includeTags.filter((t) => t !== tag);
    state.page = 1;
    renderTagSidebar();
    renderToolbar();
    scheduleSearch();
}

function addCustomTag() {
    const custom = state.tagSearch.trim().toLowerCase();
    if (custom.length >= 2 && !state.includeTags.includes(custom)) {
        state.includeTags.push(custom);
        state.tagSearch = '';
        state.page = 1;
        renderTagSidebar();
        renderToolbar();
        scheduleSearch();
    }
}

async function openDetail(card) {
    state.selectedCard = card;
    state.detail = null;
    state.detailLoading = true;
    renderMain();

    try {
        const provider = getCurrentProvider();
        const d = await provider.fetchDetail(card);
        state.detail = d;
    } catch {
        toastr.error('Failed to load character details');
        state.selectedCard = null;
    } finally {
        state.detailLoading = false;
        renderMain();
    }
}

async function handleImport() {
    const card = state.selectedCard;
    if (!card || state.importing) return;

    state.importing = true;
    renderMain();

    try {
        const provider = getCurrentProvider();
        await provider.importCard(card, state.detail);
        toastr.success(`Imported "${card.name}" successfully!`);

        // Refresh ST character list
        try {
            const ctx = SillyTavern.getContext();
            if (typeof ctx.getCharacters === 'function') {
                await ctx.getCharacters();
            }
        } catch { /* ignore */ }
    } catch (err) {
        toastr.error(err instanceof Error ? err.message : 'Import failed');
    } finally {
        state.importing = false;
        renderMain();
    }
}

async function handleLoginSubmit() {
    if (state.loginLoading) return;

    if (state.sourceId === 'pygmalion') {
        const username = $('#cb-login-user').val()?.trim();
        const password = $('#cb-login-pass').val();
        if (!username || !password) {
            toastr.warning('Please enter username and password');
            return;
        }
        state.loginLoading = true;
        renderLoginModal();
        try {
            await pygmalionLogin(username, password);
            state.pygLoggedIn = true;
            setPersistLogin('pygmalion', true);
            state.showLoginModal = false;
            state.nsfw = true;
            setPersistNsfw(state.sourceId, true);
            state.page = 1;
            toastr.success('Logged in to Pygmalion! NSFW content enabled.');
            renderLoginModal();
            renderAll();
            scheduleSearch();
        } catch (err) {
            toastr.error(err instanceof Error ? err.message : 'Login failed');
        } finally {
            state.loginLoading = false;
            renderLoginModal();
        }
    } else if (state.sourceId === 'chartavern') {
        const cookie = $('#cb-login-cookie').val()?.trim();
        if (!cookie) {
            toastr.warning('Please paste your session cookie');
            return;
        }
        state.loginLoading = true;
        renderLoginModal();
        try {
            setCTCookie(cookie);
            state.ctLoggedIn = true;
            setPersistLogin('chartavern', true);
            state.showLoginModal = false;
            state.nsfw = true;
            setPersistNsfw(state.sourceId, true);
            state.page = 1;
            toastr.success('CharacterTavern session cookie set! NSFW content enabled.');
            renderLoginModal();
            renderAll();
            scheduleSearch();
        } catch (err) {
            toastr.error(err instanceof Error ? err.message : 'Cookie validation failed');
        } finally {
            state.loginLoading = false;
            renderLoginModal();
        }
    }
}

function handleLogout() {
    if (state.sourceId === 'pygmalion') {
        pygmalionLogout();
        state.pygLoggedIn = false;
        setPersistLogin('pygmalion', false);
        state.nsfw = false;
        state.page = 1;
        toastr.info('Logged out of Pygmalion.');
    } else if (state.sourceId === 'chartavern') {
        clearCTCookie();
        state.ctLoggedIn = false;
        setPersistLogin('chartavern', false);
        state.nsfw = false;
        state.page = 1;
        toastr.info('Logged out of CharacterTavern.');
    }
    renderAll();
    scheduleSearch();
}

// ════════════════════════════════════════════════
// Open / Close browser
// ════════════════════════════════════════════════

function openBrowser() {
    if ($('#cb-overlay').length) return;

    // Reset state for fresh open
    const provider = getCurrentProvider();
    state.sort = state.sort || provider.defaultSort;
    state.nsfw = getPersistNsfw(state.sourceId);
    state.pygLoggedIn = getPersistLogin('pygmalion');
    state.ctLoggedIn = getPersistLogin('chartavern');
    state.results = [];
    state.selectedCard = null;
    state.detail = null;
    state.error = null;

    const html = `
        <div id="cb-overlay">
            <div id="cb-header"></div>
            <div id="cb-toolbar"></div>
            <div id="cb-filters-panel" class="hidden"></div>
            <div id="cb-content">
                <div id="cb-tag-sidebar" class="hidden"></div>
                <div id="cb-main"></div>
            </div>
        </div>
    `;

    $('body').append(html);
    bindEvents();
    renderAll();
    scheduleSearch();

    // ESC to close
    $(document).on('keydown.cbrowser', (e) => {
        if (e.key === 'Escape') {
            if (state.showLoginModal) {
                state.showLoginModal = false;
                renderLoginModal();
            } else if (state.selectedCard) {
                state.selectedCard = null;
                state.detail = null;
                renderMain();
            } else {
                closeBrowser();
            }
        }
    });
}

function closeBrowser() {
    $('#cb-overlay').remove();
    $('#cb-login-modal-overlay').remove();
    $(document).off('keydown.cbrowser');
}

// ════════════════════════════════════════════════
// Utility
// ════════════════════════════════════════════════

function escHtml(str) {
    if (typeof str !== 'string') return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// ════════════════════════════════════════════════
// Extension initialization
// ════════════════════════════════════════════════

function addMenuButton() {
    // Don't add twice
    if ($('#cb-menu-btn').length) return true;

    const $menu = $('#extensionsMenu');
    if (!$menu.length) {
        console.log('[chub-search] #extensionsMenu not found yet');
        return false;
    }

    const $menuBtn = $(`
        <div id="cb-menu-btn" class="list-group-item list-group-item-action clickable" title="Character Browser">
            <i class="fa-solid fa-cloud-arrow-down"></i>
            <span>Character Browser</span>
        </div>
    `);

    $menu.append($menuBtn);

    $menuBtn.on('click', () => {
        // Close the wand menu dropdown
        $('#extensionsMenu').css('display', 'none');
        openBrowser();
    });

    console.log('[chub-search] Character Browser button registered in #extensionsMenu');
    return true;
}

/**
 * Add a fallback button in the top navigation bar, so it's always accessible
 * regardless of the wand menu state.
 */
function addTopBarButton() {
    if ($('#cb-topbar-btn').length) return;

    const $btn = $(`
        <div id="cb-topbar-btn" class="fa-solid fa-cloud-arrow-down interactable"
             title="Character Browser"
             style="cursor:pointer;font-size:16px;padding:5px;opacity:0.7"
        ></div>
    `);

    // Try multiple possible locations in the top bar
    const targets = [
        '#leftSendForm',
        '#form_sheld .range-block',
        '#top-settings-holder',
    ];

    let placed = false;
    for (const sel of targets) {
        const $target = $(sel);
        if ($target.length) {
            $target.append($btn);
            placed = true;
            console.log(`[chub-search] Topbar button added to ${sel}`);
            break;
        }
    }

    if (!placed) {
        console.log('[chub-search] Could not find a place for topbar button');
        return;
    }

    $btn.on('click', () => openBrowser());
}

jQuery(async () => {
    console.log('[chub-search] Extension script executing...');

    // Try to add button immediately
    if (!addMenuButton()) {
        // If #extensionsMenu doesn't exist yet, poll for it
        let attempts = 0;
        const interval = setInterval(() => {
            attempts++;
            if (addMenuButton()) {
                clearInterval(interval);
            } else if (attempts > 60) {
                // After 30s, give up on wand menu and add topbar button instead
                clearInterval(interval);
                console.warn('[chub-search] #extensionsMenu never appeared, adding topbar button');
                addTopBarButton();
            }
        }, 500);
    }

    // Also add a topbar button as fallback so extension is always accessible
    setTimeout(() => addTopBarButton(), 3000);

    // Also try via eventSource if available
    try {
        const ctx = SillyTavern.getContext();
        if (ctx.eventSource && ctx.event_types) {
            const readyEvent = ctx.event_types.APP_READY || 'appReady';
            ctx.eventSource.on(readyEvent, () => {
                addMenuButton();
            });
        }
    } catch (e) {
        console.log('[chub-search] SillyTavern context not available:', e.message);
    }

    console.log('[chub-search] Character Browser extension loaded');
});
