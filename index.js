/* 底栏收纳助手 — TauriTavern / SillyTavern 纯前端第三方扩展
 *
 * 模型：
 *   发送键左侧一个收纳图标（#tt-dock-trigger），点开是贴着它弹出的面板（#tt-dock-pop）。
 *   面板默认是空的：不自动包含任何项。
 *   面板里有两个视图：
 *     dock —— 已收纳的内容，点一下执行，点 × 放回魔棒
 *     add  —— 可收纳的候选：魔棒菜单里还没收的项 + 页面上扫描到的悬浮层
 *   一旦某项被收进面板，它在魔棒菜单里会被隐藏（display:none），放回时恢复。
 */
(() => {
    'use strict';

    if (window.__TT_BOTTOM_DOCK__) return;
    window.__TT_BOTTOM_DOCK__ = true;

    const NAMESPACE = 'tt-bottom-dock';
    const STATE_KEY = 'dock-v1';
    const LOCAL_KEY = 'tt-bottom-dock:state';
    const TRIGGER_ID = 'tt-dock-trigger';
    const POP_ID = 'tt-dock-pop';
    const HIDE_STYLE_ID = 'tt-dock-hide-style';
    const TOAST_ID = 'tt-dock-toast';
    const HINT_ID = 'tt-dock-pick-hint';
    const LONG_PRESS_MS = 550;

    const DEFAULT_STATE = {
        added: [],      // 已收进面板的魔棒项 key
        usage: {},      // key -> 次数
        picks: [],      // 已收纳的悬浮件
    };

    let state = normalizeState(null);
    let entries = new Map();
    let keyIndex = new Map();
    let wandHidden = new Set();
    let menuObserver = null;
    let refreshTimer = 0;
    let saveTimer = 0;
    let picking = false;
    let pickHintEl = null;
    let popEl = null;
    let popView = 'dock';
    let popOpen = false;
    let started = false;

    /* ───────────────────────── 小工具 ───────────────────────── */

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function toast(message) {
        let node = document.getElementById(TOAST_ID);
        if (!node) {
            node = el('div', '', '');
            node.id = TOAST_ID;
            document.body.append(node);
        }
        node.textContent = message;
        node.classList.add('is-visible');
        clearTimeout(node.__timer);
        node.__timer = setTimeout(() => node.classList.remove('is-visible'), 1600);
    }

    /** 用原生 click：能带上 label/input 的默认行为，比纯 dispatchEvent 更贴近真实点击。 */
    function fireClick(node) {
        try {
            if (typeof node.click === 'function') {
                node.click();
                return true;
            }
        } catch {
            /* 落到事件派发 */
        }
        try {
            node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
            return true;
        } catch {
            return false;
        }
    }

    function bindLongPress(node, handler) {
        let timer = 0;
        let fired = false;
        let startX = 0;
        let startY = 0;
        const cancel = () => clearTimeout(timer);

        node.addEventListener('pointerdown', event => {
            if (event.pointerType === 'mouse' && event.button !== 0) return;
            fired = false;
            startX = event.clientX;
            startY = event.clientY;
            cancel();
            timer = setTimeout(() => {
                fired = true;
                handler();
            }, LONG_PRESS_MS);
        });
        node.addEventListener('pointermove', event => {
            if (Math.abs(event.clientX - startX) > 8 || Math.abs(event.clientY - startY) > 8) cancel();
        });
        node.addEventListener('pointerup', cancel);
        node.addEventListener('pointercancel', cancel);
        node.addEventListener('pointerleave', cancel);
        node.addEventListener('click', event => {
            if (!fired) return;
            fired = false;
            event.preventDefault();
            event.stopPropagation();
        }, true);
    }

    /* ───────────────────────── 持久化 ───────────────────────── */

    function normalizeState(value) {
        const next = clone(DEFAULT_STATE);
        if (!value || typeof value !== 'object') return next;
        if (Array.isArray(value.added)) {
            next.added = value.added.filter(key => typeof key === 'string');
        } else if (Array.isArray(value.pinned)) {
            // 0.3.x 的 pinned 视为"用户想留在面板里的项"
            next.added = value.pinned.filter(key => typeof key === 'string');
        }
        if (value.usage && typeof value.usage === 'object') {
            for (const [key, count] of Object.entries(value.usage)) {
                if (typeof key === 'string' && Number.isFinite(Number(count))) {
                    next.usage[key] = Number(count);
                }
            }
        }
        if (Array.isArray(value.picks)) {
            next.picks = value.picks
                .filter(item => item && typeof item.selector === 'string' && item.selector.trim())
                .map(item => ({
                    selector: String(item.selector),
                    label: typeof item.label === 'string' ? item.label : '',
                    icon: typeof item.icon === 'string' ? item.icon : '',
                    fp: item.fp && typeof item.fp === 'object'
                        ? {
                            tag: typeof item.fp.tag === 'string' ? item.fp.tag : '',
                            classes: Array.isArray(item.fp.classes)
                                ? item.fp.classes.filter(name => typeof name === 'string').slice(0, 4)
                                : [],
                            text: typeof item.fp.text === 'string' ? item.fp.text.slice(0, 16) : '',
                        }
                        : null,
                }));
        }
        return next;
    }

    async function getStore() {
        const root = window.__TAURITAVERN__;
        if (!root) return null;
        try {
            await (root.ready ?? window.__TAURITAVERN_MAIN_READY__);
        } catch {
            /* 桥未就绪不阻断 */
        }
        return root?.api?.extension?.store ?? null;
    }

    async function loadState() {
        try {
            const store = await getStore();
            if (store?.tryGetJson) {
                const result = await store.tryGetJson({ namespace: NAMESPACE, key: STATE_KEY });
                if (result?.found) {
                    state = normalizeState(result.value);
                    return;
                }
            }
        } catch (error) {
            console.warn('[dock] store read failed', error);
        }
        try {
            const raw = localStorage.getItem(LOCAL_KEY);
            if (raw) state = normalizeState(JSON.parse(raw));
        } catch {
            state = normalizeState(null);
        }
    }

    function saveState(immediate = false) {
        clearTimeout(saveTimer);
        const write = async () => {
            const snapshot = clone(state);
            try {
                localStorage.setItem(LOCAL_KEY, JSON.stringify(snapshot));
            } catch {
                /* localStorage 只是兜底 */
            }
            try {
                const store = await getStore();
                if (store?.setJson) {
                    await store.setJson({ namespace: NAMESPACE, key: STATE_KEY, value: snapshot });
                }
            } catch (error) {
                console.warn('[dock] store write failed', error);
            }
        };
        if (immediate) {
            void write();
            return;
        }
        saveTimer = setTimeout(write, 300);
    }

    /* ───────────────────────── 魔棒菜单采集 ───────────────────────── */

    function rowLabel(row) {
        const span = row.querySelector(':scope > span') || row.querySelector('span');
        const raw = (span?.textContent ?? row.getAttribute('aria-label') ?? row.getAttribute('title') ?? '')
            .replace(/\s+/gu, ' ')
            .trim();
        if (raw) return raw.slice(0, 14);
        const text = (row.textContent ?? '').replace(/\s+/gu, ' ').trim();
        return text ? text.slice(0, 14) : '未命名';
    }

    function rowIcon(row) {
        const icon = row.querySelector('i[class*="fa-"]');
        if (icon) {
            const token = [...icon.classList].find(name =>
                name.startsWith('fa-') && !/^fa-(fw|solid|regular|brands|duotone|sharp|light|thin)$/u.test(name));
            if (token) return { type: 'fa', value: token };
        }
        const img = row.querySelector('img');
        if (img?.getAttribute('src')) return { type: 'img', value: img.getAttribute('src') };
        return { type: 'text', value: rowLabel(row).slice(0, 1) };
    }

    function menuRows() {
        const menu = document.getElementById('extensionsMenu');
        if (!menu) return [];
        const rows = [];
        menu.querySelectorAll('.list-group-item').forEach(row => rows.push(row));
        menu.querySelectorAll('.extension_container > *').forEach(row => {
            if (!rows.includes(row)) rows.push(row);
        });
        return rows;
    }

    function collectEntries() {
        const next = new Map();
        keyIndex = new Map();
        const rows = menuRows();

        let order = 0;
        for (const row of rows) {
            if (!(row instanceof HTMLElement)) continue;
            if (row.id.startsWith('tt-dock')) continue;
            const container = row.closest('.extension_container')?.id || 'root';
            const label = rowLabel(row);
            const meta = { id: row.id || '', container, label, dup: 0, order: order++ };

            let key = row.id ? `id:${row.id}` : `c:${container}:${label}`;
            if (next.has(key)) {
                const same = [...keyIndex.entries()].filter(([, info]) =>
                    info.container === container && info.label === label).length;
                meta.dup = same;
                key = `${key}#${meta.dup}`;
            }
            keyIndex.set(key, meta);
            next.set(key, { key, label, icon: rowIcon(row), order: meta.order });
        }
        return next;
    }

    function findByKey(key) {
        const meta = keyIndex.get(key);
        if (!meta) return null;
        if (meta.id) return document.getElementById(meta.id);

        const matches = menuRows().filter(row =>
            (row.closest('.extension_container')?.id || 'root') === meta.container
            && rowLabel(row) === meta.label);
        return matches[meta.dup] ?? matches[0] ?? null;
    }

    /** 收纳了就藏起来，放回就恢复。插件重渲染后由 refresh 再次套用。 */
    function applyWandVisibility() {
        const want = new Set(state.added);

        for (const key of [...wandHidden]) {
            if (want.has(key)) continue;
            const row = findByKey(key);
            if (row) row.style.removeProperty('display');
            wandHidden.delete(key);
        }

        for (const key of want) {
            const row = findKeyRow(key);
            if (!row) continue;
            if (row.style.display !== 'none') row.style.display = 'none';
            wandHidden.add(key);
        }

        // 容器里的项全被收走时，容器本身也收起来，避免魔棒里留空壳
        const menu = document.getElementById('extensionsMenu');
        if (!menu) return;
        for (const container of menu.querySelectorAll('.extension_container')) {
            const children = [...container.children];
            if (!children.length) continue;
            const allHidden = children.every(child => child.style.display === 'none');
            if (allHidden) {
                if (container.style.display !== 'none') container.style.display = 'none';
            } else if (container.style.display === 'none') {
                container.style.removeProperty('display');
            }
        }
    }

    /** applyWandVisibility 自己的查找：必须在"已隐藏"状态下也能找到行。 */
    function findKeyRow(key) {
        const meta = keyIndex.get(key);
        if (!meta) return null;
        if (meta.id) return document.getElementById(meta.id);
        const matches = menuRows()
            .filter(row => (row.closest('.extension_container')?.id || 'root') === meta.container)
            .filter(row => rowLabel(row) === meta.label);
        return matches[meta.dup] ?? matches[0] ?? null;
    }

    function isAdded(key) {
        return state.added.includes(key);
    }

    function addEntry(key) {
        if (isAdded(key)) return;
        state.added.push(key);
        applyWandVisibility();
        saveState();
        renderPop();
        positionPop();
    }

    function removeEntry(key) {
        state.added = state.added.filter(item => item !== key);
        applyWandVisibility();
        saveState();
        renderPop();
        positionPop();
        toast('已放回魔棒菜单');
    }

    /* ───────────────────────── 收纳图标 ───────────────────────── */

    function ensureTrigger() {
        let trigger = document.getElementById(TRIGGER_ID);
        if (trigger) return trigger;

        const right = document.getElementById('rightSendForm');
        if (!right) return null;

        trigger = el('button', 'tt-dock-trigger');
        trigger.type = 'button';
        trigger.id = TRIGGER_ID;
        trigger.title = '收纳';
        trigger.setAttribute('aria-label', '收纳');
        trigger.setAttribute('aria-haspopup', 'dialog');
        trigger.append(el('i', 'fa-solid fa-fw fa-box-archive'));
        trigger.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            togglePop();
        });
        bindLongPress(trigger, () => {
            closePop();
            togglePickMode(true);
        });

        right.insertBefore(trigger, right.firstElementChild);
        return trigger;
    }

    /* ───────────────────────── 面板 ───────────────────────── */

    function togglePop() {
        if (popOpen) closePop();
        else openPop();
    }

    function openPop() {
        if (!popEl) {
            popEl = el('div', '', '');
            popEl.id = POP_ID;
            popEl.setAttribute('role', 'dialog');
            popEl.setAttribute('aria-label', '收纳');
            popEl.addEventListener('click', onPopClick);
            document.body.append(popEl);
        }
        popOpen = true;
        popView = 'dock';
        popEl.classList.add('is-open');
        document.getElementById(TRIGGER_ID)?.classList.add('is-active');
        renderPop();
        positionPop();
        document.addEventListener('pointerdown', onDocPointerDown, true);
    }

    function closePop() {
        popOpen = false;
        popEl?.classList.remove('is-open');
        document.getElementById(TRIGGER_ID)?.classList.remove('is-active');
        document.removeEventListener('pointerdown', onDocPointerDown, true);
    }

    function onDocPointerDown(event) {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`#${POP_ID}, #${TRIGGER_ID}`)) return;
        closePop();
    }

    function positionPop() {
        if (!popEl) return;
        const trigger = document.getElementById(TRIGGER_ID);
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const vw = window.innerWidth || 360;
        const width = Math.min(360, vw - 16);
        let left = rect.right - width;
        left = Math.max(8, Math.min(left, vw - width - 8));
        popEl.style.width = `${width}px`;
        popEl.style.left = `${Math.round(left)}px`;
        popEl.style.bottom = `${Math.round((window.innerHeight || 640) - rect.top + 8)}px`;
    }

    function chipGlyph(icon) {
        if (icon?.type === 'fa') return el('i', `fa-solid fa-fw ${icon.value} tt-dock-icon`);
        if (icon?.type === 'img') {
            const img = el('img', 'tt-dock-img');
            img.src = icon.value;
            img.alt = '';
            return img;
        }
        return el('span', 'tt-dock-glyph', String(icon?.value || '·').slice(0, 1));
    }

    function renderPop() {
        if (!popEl) return;
        popEl.replaceChildren();

        const header = el('div', 'tt-dock-header');
        const title = el('div', 'tt-dock-title', popView === 'dock' ? '收纳' : '添加到收纳');
        title.append(el('span', 'tt-dock-count', String(state.added.length + state.picks.length)));
        const close = el('button', 'tt-dock-close', '×');
        close.type = 'button';
        close.dataset.action = 'close';
        close.title = '关闭';
        header.append(title, close);

        const body = el('div', 'tt-dock-body');
        if (popView === 'dock') body.append(...dockSections());
        else body.append(...addSections());

        const footer = el('div', 'tt-dock-footer');
        if (popView === 'dock') {
            const add = el('button', 'tt-dock-action', '＋ 添加');
            add.type = 'button';
            add.dataset.action = 'view-add';
            const pick = el('button', 'tt-dock-action', '收纳悬浮件');
            pick.type = 'button';
            pick.dataset.action = 'pick';
            footer.append(add, pick);
        } else {
            const back = el('button', 'tt-dock-action', '← 返回');
            back.type = 'button';
            back.dataset.action = 'view-dock';
            const pick = el('button', 'tt-dock-action', '点选悬浮件');
            pick.type = 'button';
            pick.dataset.action = 'pick';
            footer.append(back, pick);
        }

        popEl.append(header, body, footer);
    }

    function section(titleText, content, note) {
        const box = el('section', 'tt-dock-section');
        box.append(el('h4', 'tt-dock-section-title', titleText));
        box.append(content);
        if (note) box.append(el('small', 'tt-dock-note', note));
        return box;
    }

    function dockSections() {
        const out = [];
        if (!state.added.length && !state.picks.length) {
            out.push(el('div', 'tt-dock-empty',
                '收纳是空的。点下面的「＋ 添加」，从魔棒菜单或页面悬浮层里挑。'));
            return out;
        }

        const added = state.added.filter(key => entries.has(key));
        if (added.length) {
            const grid = el('div', 'tt-dock-grid');
            for (const key of added) {
                const entry = entries.get(key);
                const cell = makeCell({ key, label: entry.label, icon: entry.icon });
                cell.append(removeButton({ key }));
                grid.append(cell);
            }
            out.push(section('已收纳 · 点按执行，× 放回', grid));
        }

        if (state.picks.length) {
            const grid = el('div', 'tt-dock-grid');
            for (const pick of state.picks) {
                const cell = makeCell({
                    pick,
                    label: pick.label || '悬浮件',
                    icon: { type: pick.icon ? 'fa' : 'text', value: pick.icon || '⚙' },
                });
                cell.append(removeButton({ pick: pick.selector }));
                grid.append(cell);
            }
            out.push(section('悬浮件 · 点按执行，× 恢复显示', grid));
        }
        return out;
    }

    function addSections() {
        const out = [];

        const available = [...entries.values()].filter(entry => !isAdded(entry.key));
        const grid = el('div', 'tt-dock-grid');
        for (const entry of available) {
            const cell = makeCell({ key: entry.key, label: entry.label, icon: entry.icon, add: true });
            grid.append(cell);
        }
        if (!available.length) {
            grid.append(el('div', 'tt-dock-empty',
                entries.size ? '魔棒菜单里的项都收完了' : '还没读到魔棒菜单，稍等或重载前端'));
        }
        out.push(section('魔棒菜单 · 点一下收进来', grid, '收进来的项会从魔棒菜单里隐藏'));

        // 兜底：扫描页面上固定定位的小元件，处理点选点不到的情况
        const floating = floatingCandidates();
        const floatGrid = el('div', 'tt-dock-grid');
        for (const node of floating) {
            const pick = pickFromNode(node);
            if (!pick || state.picks.some(item => item.selector === pick.selector)) continue;
            const cell = makeCell({
                label: describeNode(node),
                icon: { type: 'text', value: '◻' },
                floating: node,
            });
            cell.title = pick.selector;
            floatGrid.append(cell);
        }
        if (!floatGrid.children.length) {
            floatGrid.append(el('div', 'tt-dock-empty', '没扫描到未收纳的悬浮层'));
        }
        out.push(section('页面悬浮层 · 点一下收进来', floatGrid, '点选模式点不到的东西，可以直接从这里挑'));

        return out;
    }

    function removeButton(data) {
        const remove = el('button', 'tt-dock-remove', '×');
        remove.type = 'button';
        remove.dataset.action = data.pick ? 'remove-pick' : 'remove-entry';
        if (data.pick) remove.dataset.pick = data.pick;
        else remove.dataset.key = data.key;
        remove.title = '放回';
        return remove;
    }

    function makeCell(item) {
        const cell = el('button', 'tt-dock-cell');
        cell.type = 'button';

        if (item.pick) {
            cell.dataset.pick = item.pick;
            cell.title = item.label;
        } else if (item.floating) {
            cell.dataset.floating = '1';
            cell.__node = item.floating;
        } else if (item.key) {
            cell.dataset.key = item.key;
            cell.title = item.label;
        }
        if (item.add) cell.classList.add('is-add');

        const glyph = el('div', 'tt-dock-cell-icon');
        glyph.append(chipGlyph(item.icon));
        const label = el('div', 'tt-dock-cell-label', item.label);
        cell.append(glyph, label);

        bindLongPress(cell, () => {
            if (item.pick) removePick(item.pick);
            else if (item.key) removeEntry(item.key);
        });
        return cell;
    }

    function onPopClick(event) {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const actionEl = target.closest('[data-action]');
        const action = actionEl?.dataset.action;

        if (action === 'close') return closePop();
        if (action === 'view-add') {
            popView = 'add';
            renderPop();
            positionPop();
            return;
        }
        if (action === 'view-dock') {
            popView = 'dock';
            renderPop();
            positionPop();
            return;
        }
        if (action === 'pick') {
            closePop();
            togglePickMode(true);
            return;
        }
        if (action === 'remove-entry') {
            event.stopPropagation();
            removeEntry(actionEl.dataset.key);
            return;
        }
        if (action === 'remove-pick') {
            event.stopPropagation();
            removePick(actionEl.dataset.pick);
            return;
        }

        const cell = target.closest('.tt-dock-cell');
        if (!cell) return;

        if (cell.__node) {
            const pick = pickFromNode(cell.__node);
            if (pick) addPick(pick);
            renderPop();
            positionPop();
            return;
        }
        if (cell.dataset.key) {
            const key = cell.dataset.key;
            if (popView === 'add') {
                addEntry(key);
                return;
            }
            runEntry(key);
            closePop();
            return;
        }
        if (cell.dataset.pick) {
            runPick(cell.dataset.pick);
            closePop();
        }
    }

    /* ───────────────────────── 执行 ───────────────────────── */

    function runEntry(key) {
        let node = findKeyRow(key) || findByKey(key);
        if (!node) {
            refresh();
            node = findKeyRow(key);
        }
        if (!node) {
            toast('这项已经不在菜单里了');
            return;
        }
        fireClick(node);
        state.usage[key] = (state.usage[key] || 0) + 1;
        saveState();
    }

    function runPick(selector) {
        const pick = state.picks.find(item => item.selector === selector);
        if (!pick) {
            toast('这条收纳记录已经失效');
            return;
        }
        const node = queryPick(pick);
        if (!node) {
            toast('这个悬浮件已经不在页面上，长按可放回');
            return;
        }
        fireClick(node);
    }

    function queryPick(pick) {
        try {
            const direct = document.querySelector(pick.selector);
            if (direct) return direct;
        } catch {
            /* 选择器失效，落到指纹 */
        }
        const fp = pick.fp;
        if (!fp?.tag) return null;
        const candidates = [...document.querySelectorAll(fp.tag)];
        return candidates.find(node => {
            if (fp.classes.length && !fp.classes.every(name => node.classList.contains(name))) return false;
            if (fp.text) {
                const text = (node.textContent || '').replace(/\s+/gu, ' ').trim();
                if (!text.includes(fp.text)) return false;
            }
            return true;
        }) ?? null;
    }

    /* ───────────────────────── 点选收纳 ───────────────────────── */

    const RANDOM_ID = /[0-9a-f]{8,}/iu;

    function cssPath(node) {
        if (node.id && /^[A-Za-z][\w-]*$/u.test(node.id) && !RANDOM_ID.test(node.id)) {
            return `#${node.id}`;
        }
        const parts = [];
        let current = node;
        while (current && current.nodeType === 1 && current !== document.body) {
            let part = current.tagName.toLowerCase();
            const classes = [...current.classList]
                .filter(name => /^[A-Za-z][\w-]*$/u.test(name) && !RANDOM_ID.test(name))
                .slice(0, 2);
            if (classes.length) part += `.${classes.join('.')}`;
            const parent = current.parentElement;
            if (parent) {
                const same = [...parent.children].filter(child => child.tagName === current.tagName);
                if (same.length > 1) part += `:nth-of-type(${same.indexOf(current) + 1})`;
            }
            parts.unshift(part);
            current = current.parentElement;
        }
        return parts.join(' > ');
    }

    function pickFromNode(node) {
        if (!(node instanceof HTMLElement)) return null;
        const selector = cssPath(node);
        if (!selector) return null;
        const raw = (node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || '')
            .replace(/\s+/gu, ' ')
            .trim();
        const label = (raw || nodeTagName(node)).slice(0, 10);
        const icon = [...(node.querySelector('i')?.classList ?? [])]
            .find(name => name.startsWith('fa-') && !/^fa-(fw|solid|regular|brands)$/u.test(name)) || '';
        const text = (node.textContent || '').replace(/\s+/gu, ' ').trim().slice(0, 12);
        return {
            selector,
            label,
            icon,
            fp: {
                tag: node.tagName.toLowerCase(),
                classes: [...node.classList].filter(name => !RANDOM_ID.test(name)).slice(0, 3),
                text,
            },
        };
    }

    function nodeTagName(node) {
        const cls = [...node.classList].filter(name => !RANDOM_ID.test(name))[0];
        return cls ? `${node.tagName.toLowerCase()}.${cls}` : node.tagName.toLowerCase();
    }

    function describeNode(node) {
        const raw = (node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || '')
            .replace(/\s+/gu, ' ')
            .trim();
        return (raw ? raw.slice(0, 10) : nodeTagName(node)).slice(0, 10);
    }

    /** 页面上固定定位、尺寸像按钮的元件。用来兜住点选点不到的悬浮层。 */
    function floatingCandidates() {
        const out = [];
        const skipInside = `#${TRIGGER_ID}, #${POP_ID}, #${HINT_ID}, #extensionsMenu, #top-bar, #form_sheld`;

        for (const node of document.body.querySelectorAll('*')) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.id.startsWith('tt-dock')) continue;
            if (node.closest(skipInside)) continue;
            let style;
            try {
                style = getComputedStyle(node);
            } catch {
                continue;
            }
            if (style.position !== 'fixed') continue;
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            // 计算值可能为空串（取不到），空串按"可见"处理，不要当成 0
            const opacity = style.opacity === '' || style.opacity == null ? 1 : Number(style.opacity);
            if (!Number.isFinite(opacity) || opacity === 0) continue;
            const rect = node.getBoundingClientRect();
            if (rect.width < 16 || rect.height < 16) continue;
            if (rect.width > 280 || rect.height > 380) continue;
            // 只留最深的那个：父级包着子级时，点击要落到真正带处理器的子级
            for (let i = out.length - 1; i >= 0; i -= 1) {
                if (out[i].contains(node)) out.splice(i, 1);
            }
            if (out.some(other => node.contains(other))) continue;
            out.push(node);
        }
        return out;
    }

    function applyPicks() {
        let style = document.getElementById(HIDE_STYLE_ID);
        if (!state.picks.length) {
            style?.remove();
            return;
        }
        if (!style) {
            style = el('style', '', '');
            style.id = HIDE_STYLE_ID;
            document.head.append(style);
        }
        style.textContent = state.picks
            .map(pick => `${pick.selector}{display:none !important;}`)
            .join('\n');
    }

    function addPick(pick) {
        if (state.picks.some(item => item.selector === pick.selector)) {
            toast('已经收纳过了');
            return;
        }
        state.picks.push(pick);
        applyPicks();
        saveState(true);
        toast(`已收纳「${pick.label}」`);
    }

    function removePick(selector) {
        state.picks = state.picks.filter(pick => pick.selector !== selector);
        applyPicks();
        saveState();
        renderPop();
        positionPop();
        toast('已移出收纳，恢复显示');
    }

    function togglePickMode(force) {
        const next = typeof force === 'boolean' ? force : !picking;
        if (next === picking) return;
        picking = next;
        document.documentElement.classList.toggle('tt-dock-picking', picking);

        if (picking) {
            closePop();
            pickHintEl = el('div', '', '');
            pickHintEl.id = HINT_ID;
            const text = el('span', '', '点一下要收纳的悬浮按钮');
            const cancel = el('button', 'tt-dock-action', '取消');
            cancel.type = 'button';
            cancel.addEventListener('click', event => {
                event.stopPropagation();
                togglePickMode(false);
            });
            pickHintEl.append(text, cancel);
            document.body.append(pickHintEl);
            document.addEventListener('click', onPickClick, true);
        } else {
            document.removeEventListener('click', onPickClick, true);
            pickHintEl?.remove();
            pickHintEl = null;
        }
    }

    /** 点选时优先用事件目标；目标是 body 或点不到（pointer-events:none）时，按坐标找固定层。 */
    function onPickClick(event) {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`#${TRIGGER_ID}, #${POP_ID}, #${HINT_ID}`)) return;

        event.preventDefault();
        event.stopPropagation();

        let node = target;
        if (node === document.body || node === document.documentElement || node.id === 'sheld' || node.id === 'chat') {
            node = fixedAtPoint(event.clientX, event.clientY) || node;
        }
        if (node === document.body || node === document.documentElement) {
            toast('这里没有可收纳的悬浮层');
            togglePickMode(false);
            return;
        }

        const pick = pickFromNode(node);
        if (pick) {
            addPick(pick);
            if (popOpen) {
                renderPop();
                positionPop();
            }
        } else {
            toast('这个元素没法收纳');
        }
        togglePickMode(false);
    }

    function fixedAtPoint(x, y) {
        const stack = typeof document.elementsFromPoint === 'function'
            ? (document.elementsFromPoint(x, y) || [])
            : [];
        for (const node of stack) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.closest(`#${TRIGGER_ID}, #${POP_ID}, #${HINT_ID}`)) continue;
            if (getComputedStyle(node).position === 'fixed') return node;
        }
        // 事件层拿不到时，按矩形命中面积最小的固定层（更可能是那个按钮）
        let best = null;
        let bestArea = Infinity;
        for (const node of floatingCandidates()) {
            const rect = node.getBoundingClientRect();
            const hit = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
            if (!hit) continue;
            const area = rect.width * rect.height;
            if (area < bestArea) {
                bestArea = area;
                best = node;
            }
        }
        return best;
    }

    /* ───────────────────────── 刷新 ───────────────────────── */

    function refresh() {
        if (!document.getElementById('form_sheld')) return;
        entries = collectEntries();
        applyWandVisibility();
        applyPicks();
        ensureTrigger();
        if (popOpen) {
            renderPop();
            positionPop();
        }
    }

    function scheduleRefresh() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refresh, 120);
    }

    function watchMenu() {
        const menu = document.getElementById('extensionsMenu');
        if (!menu) {
            setTimeout(watchMenu, 500);
            return;
        }
        menuObserver?.disconnect();
        menuObserver = new MutationObserver(scheduleRefresh);
        menuObserver.observe(menu, { childList: true, subtree: true, attributes: true, attributeFilter: ['id', 'class', 'style'] });
        refresh();
    }

    /* ───────────────────────── 启动 ───────────────────────── */

    async function start() {
        if (started) return;
        started = true;

        await loadState();
        ensureTrigger();
        refresh();
        watchMenu();
        applyPicks();

        window.addEventListener('tt-window-changed', () => {
            scheduleRefresh();
            if (popOpen) positionPop();
        });
        window.addEventListener('resize', () => {
            scheduleRefresh();
            if (popOpen) positionPop();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') closePop();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => void start(), { once: true });
    } else {
        void start();
    }
})();
