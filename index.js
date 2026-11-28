/* 底栏收纳助手 — TauriTavern / SillyTavern 纯前端第三方扩展
 *
 * 思路：不移动、不改写任何插件自己的 DOM，只做两件事：
 *   1) 采集 #extensionsMenu（魔棒菜单）里的行，底栏放常用项，点击时代理原元素 click；
 *   2) 「点选收纳」把某个悬浮件用一条 display:none 规则藏起来，底栏放一个代理点击的 chip。
 * 这样插件自己的状态机、面板、生命周期都不受影响，随时可撤销。
 */
(() => {
    'use strict';

    if (window.__TT_BOTTOM_DOCK__) {
        return;
    }
    window.__TT_BOTTOM_DOCK__ = true;

    const NAMESPACE = 'tt-bottom-dock';
    const STATE_KEY = 'dock-v1';
    const LOCAL_KEY = 'tt-bottom-dock:state';
    const BAR_ID = 'tt-dock';
    const INLINE_ID = 'tt-dock-inline';
    const SHEET_ID = 'tt-dock-sheet';
    const HIDE_STYLE_ID = 'tt-dock-hide-style';
    const TOAST_ID = 'tt-dock-toast';
    const HINT_ID = 'tt-dock-pick-hint';
    const LONG_PRESS_MS = 550;

    const DEFAULT_STATE = {
        enabled: true,
        pinned: [],
        usage: {},
        picks: [],
        maxAuto: 4,
    };

    /** @type {typeof DEFAULT_STATE} */
    let state = normalizeState(null);
    /** @type {Map<string, {key:string, label:string, icon:any, order:number, getElement:()=>HTMLElement|null}>} */
    let entries = new Map();
    let menuObserver = null;
    let refreshTimer = 0;
    let saveTimer = 0;
    let picking = false;
    let pickHintEl = null;
    let sheetEl = null;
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

    /* ───────────────────────── 持久化 ───────────────────────── */

    function normalizeState(value) {
        const next = clone(DEFAULT_STATE);
        if (!value || typeof value !== 'object') {
            return next;
        }
        if (typeof value.enabled === 'boolean') next.enabled = value.enabled;
        if (Array.isArray(value.pinned)) {
            next.pinned = value.pinned.filter(item => typeof item === 'string');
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
                    // 指纹：选择器失效时（插件重渲染换了 id/class 顺序）的兜底匹配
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
        if (Number.isFinite(Number(value.maxAuto))) {
            next.maxAuto = Math.min(8, Math.max(0, Math.round(Number(value.maxAuto))));
        }
        return next;
    }

    async function getStore() {
        const root = window.__TAURITAVERN__;
        if (!root) {
            return null;
        }
        try {
            await (root.ready ?? window.__TAURITAVERN_MAIN_READY__);
        } catch {
            /* 主桥未就绪也不阻断 */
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
            console.warn('[bottom-dock] store read failed', error);
        }
        try {
            const raw = localStorage.getItem(LOCAL_KEY);
            if (raw) {
                state = normalizeState(JSON.parse(raw));
            }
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
                console.warn('[bottom-dock] store write failed', error);
            }
        };
        if (immediate) {
            void write();
            return;
        }
        saveTimer = setTimeout(write, 300);
    }

    /* ───────────────────────── 采集魔棒菜单 ───────────────────────── */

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

    /** key → 定位信息。不存 DOM 引用，插件重渲染后按 key 重新查活节点。 */
    let keyIndex = new Map();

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

    function resolveDockItems() {
        const pinned = state.pinned.filter(key => entries.has(key));
        const rest = [...entries.values()]
            .filter(entry => !pinned.includes(entry.key))
            .sort((a, b) => (state.usage[b.key] || 0) - (state.usage[a.key] || 0) || a.order - b.order)
            .slice(0, Math.max(0, state.maxAuto - pinned.length));
        return [...pinned.map(key => entries.get(key)), ...rest];
    }

    function bumpUsage(key) {
        state.usage[key] = (state.usage[key] || 0) + 1;
        saveState();
        scheduleResort();
    }

    /** 点击当下不重建底栏：被点的 chip 不能在手势中途被移除，排序延后一次。 */
    let resortTimer = 0;
    function scheduleResort() {
        const rendered = [...(document.getElementById(BAR_ID)?.children ?? [])]
            .map(chip => chip.dataset.key)
            .filter(Boolean)
            .join('|');
        clearTimeout(resortTimer);
        resortTimer = setTimeout(() => {
            const next = resolveDockItems().map(item => item.key).join('|');
            if (next !== rendered) renderBar();
        }, 900);
    }

    /* ───────────────────────── 底栏 ───────────────────────── */

    function ensureBar() {
        let bar = document.getElementById(BAR_ID);
        if (bar) return bar;
        const form = document.getElementById('form_sheld');
        if (!form || !form.parentElement) return null;

        bar = el('div', '', '');
        bar.id = BAR_ID;
        bar.setAttribute('role', 'toolbar');
        bar.setAttribute('aria-label', '底栏收纳助手');

        bar.addEventListener('click', event => {
            const chip = event.target.closest('.tt-dock-chip');
            if (!chip) return;
            if (chip.dataset.pick) {
                runPick(chip.dataset.pick);
                return;
            }
            if (chip.dataset.action === 'sheet') {
                openSheet();
                return;
            }
            if (chip.dataset.key) {
                runEntry(chip.dataset.key);
            }
        });

        form.parentElement.insertBefore(bar, form);
        return bar;
    }

    /* ───────────────── 发送键左侧的悬浮件图标位 ───────────────── */

    function ensureInline() {
        let slot = document.getElementById(INLINE_ID);
        if (slot) return slot;

        const right = document.getElementById('rightSendForm');
        if (!right) return null;

        slot = el('div', '', '');
        slot.id = INLINE_ID;
        slot.setAttribute('role', 'group');
        slot.setAttribute('aria-label', '收纳的悬浮件');
        slot.addEventListener('click', event => {
            const chip = event.target.closest('.tt-dock-inline-chip');
            if (chip?.dataset.pick) runPick(chip.dataset.pick);
        });
        // 放在 #send_but 之前，即小飞机左侧
        right.insertBefore(slot, right.firstElementChild);
        return slot;
    }

    function renderInline() {
        const slot = ensureInline();
        if (!slot) return;

        if (!state.picks.length) {
            slot.replaceChildren();
            slot.classList.add('is-empty');
            return;
        }
        slot.classList.remove('is-empty');
        slot.replaceChildren();

        for (const pick of state.picks) {
            const chip = el('button', 'tt-dock-inline-chip');
            chip.type = 'button';
            chip.dataset.pick = pick.selector;
            chip.title = pick.label || '悬浮件';
            chip.append(chipGlyph({ type: pick.icon ? 'fa' : 'text', value: pick.icon || '⚙' }));
            bindLongPress(chip, () => removePick(pick.selector));
            slot.append(chip);
        }
    }

    function chipGlyph(icon) {
        if (icon?.type === 'fa') {
            return el('i', `fa-solid fa-fw ${icon.value} tt-dock-icon`);
        }
        if (icon?.type === 'img') {
            const img = el('img', 'tt-dock-img');
            img.src = icon.value;
            img.alt = '';
            return img;
        }
        return el('span', 'tt-dock-glyph', String(icon?.value || '·').slice(0, 1));
    }

    function makeChip(item) {
        const chip = el('button', 'tt-dock-chip');
        chip.type = 'button';
        if (item.pick) {
            chip.dataset.pick = item.pick.selector;
            chip.title = item.pick.label || '悬浮件';
            chip.append(chipGlyph({ type: item.pick.icon ? 'fa' : 'text', value: item.pick.icon || '⚙' }));
            chip.append(el('span', 'tt-dock-label', item.pick.label || '悬浮件'));
        } else {
            chip.dataset.key = item.key;
            chip.title = item.label;
            chip.append(chipGlyph(item.icon));
            chip.append(el('span', 'tt-dock-label', item.label));
            if (state.pinned.includes(item.key)) chip.classList.add('is-pinned');
        }
        bindLongPress(chip, () => {
            if (item.pick) {
                removePick(item.pick.selector);
            } else {
                togglePin(item.key);
            }
        });
        return chip;
    }

    function renderBar() {
        const bar = ensureBar();
        if (!bar) return;
        bar.replaceChildren();
        bar.classList.toggle('is-min', !state.enabled);

        if (state.enabled) {
            for (const item of resolveDockItems()) {
                bar.append(makeChip(item));
            }
        }

        // 停用时也保留这一个把手，否则没有办法再打开面板恢复
        const more = el('button', 'tt-dock-chip is-more');
        more.type = 'button';
        more.dataset.action = 'sheet';
        more.title = '全部快捷入口';
        more.append(el('i', 'fa-solid fa-fw fa-ellipsis'));
        more.append(el('span', 'tt-dock-label', state.enabled ? '全部' : '收纳'));
        bar.append(more);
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

    function togglePin(key) {
        const index = state.pinned.indexOf(key);
        if (index >= 0) {
            state.pinned.splice(index, 1);
            toast('已取消固定');
        } else {
            state.pinned.push(key);
            toast('已固定到底栏');
        }
        saveState();
        renderBar();
        if (sheetEl) renderSheet();
    }

    /* ───────────────────────── 执行 ───────────────────────── */

    function runEntry(key) {
        let node = findByKey(key);
        if (!node) {
            refresh();
            node = findByKey(key);
        }
        if (!node) {
            toast('这项已经不在菜单里了');
            return;
        }
        node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        bumpUsage(key);
    }

    function runPick(selector) {
        const pick = state.picks.find(item => item.selector === selector);
        if (!pick) {
            toast('这条收纳记录已经失效');
            return;
        }
        const node = queryPick(pick);
        if (!node) {
            toast('这个悬浮件已经不在页面上，长按可移除');
            return;
        }
        node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    }

    /** 先按选择器找；插件重渲染改了 id/class 时，用点选时记下的指纹兜底。 */
    function queryPick(pick) {
        try {
            const direct = document.querySelector(pick.selector);
            if (direct) return direct;
        } catch {
            /* 选择器语法失效，落到指纹 */
        }
        const fp = pick.fp;
        if (!fp?.tag) return null;
        const candidates = [...document.querySelectorAll(fp.tag)];
        return candidates.find(node => {
            if (node.closest(`#${INLINE_ID}`)) return false;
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
                .filter(name => /^[A-Za-z][\w-]*$/u.test(name))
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

    function removePick(selector) {
        state.picks = state.picks.filter(pick => pick.selector !== selector);
        applyPicks();
        saveState();
        renderInline();
        if (sheetEl) renderSheet();
        toast('已移出收纳，恢复显示');
    }

    function togglePickMode(force) {
        const next = typeof force === 'boolean' ? force : !picking;
        if (next === picking) return;
        picking = next;
        document.documentElement.classList.toggle('tt-dock-picking', picking);

        if (picking) {
            pickHintEl = el('div', '', '');
            pickHintEl.id = HINT_ID;
            const text = el('span', '', '点一下要收纳的悬浮按钮');
            const cancel = el('button', 'tt-dock-chip', '取消');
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

    function onPickClick(event) {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`#${BAR_ID}, #${INLINE_ID}, #${SHEET_ID}, #${HINT_ID}`)) return;
        if (target === document.body || target === document.documentElement) return;

        event.preventDefault();
        event.stopPropagation();

        const selector = cssPath(target);
        const label = (target.getAttribute('aria-label') || target.getAttribute('title') || target.textContent || '')
            .replace(/\s+/gu, ' ')
            .trim()
            .slice(0, 10) || '悬浮件';
        const iconToken = [...(target.querySelector('i')?.classList ?? [])]
            .find(name => name.startsWith('fa-') && !/^fa-(fw|solid|regular|brands)$/u.test(name)) || '';

        // 指纹只取稳定部分：标签名、前几个 class、短文本
        const text = (target.textContent || '').replace(/\s+/gu, ' ').trim().slice(0, 12);
        const fp = {
            tag: target.tagName.toLowerCase(),
            classes: [...target.classList].filter(name => !RANDOM_ID.test(name)).slice(0, 3),
            text,
        };

        if (state.picks.some(pick => pick.selector === selector)) {
            toast('已经收纳过了');
        } else {
            state.picks.push({ selector, label, icon: iconToken, fp });
            applyPicks();
            saveState(true);
            renderInline();
            toast(`已收纳「${label}」`);
        }
        togglePickMode(false);
    }

    /* ───────────────────────── 面板 ───────────────────────── */

    function openSheet() {
        if (!sheetEl) {
            sheetEl = el('div', '', '');
            sheetEl.id = SHEET_ID;
            sheetEl.addEventListener('click', onSheetClick);
            document.body.append(sheetEl);
        }
        sheetEl.classList.add('is-open');
        renderSheet();
    }

    function closeSheet() {
        sheetEl?.classList.remove('is-open');
    }

    function renderSheet() {
        if (!sheetEl || !sheetEl.classList.contains('is-open')) return;
        sheetEl.replaceChildren();

        const backdrop = el('div', 'tt-dock-backdrop');
        backdrop.dataset.action = 'close';

        const panel = el('div', 'tt-dock-panel');

        const header = el('div', 'tt-dock-header');
        const title = el('div', 'tt-dock-title', '快捷入口');
        const count = el('span', 'tt-dock-count', `${entries.size}`);
        title.append(count);
        const close = el('button', 'tt-dock-chip', '关闭');
        close.type = 'button';
        close.dataset.action = 'close';
        header.append(title, close);

        const body = el('div', 'tt-dock-body');

        const grid = el('div', 'tt-dock-grid');
        for (const entry of [...entries.values()]) {
            grid.append(makeSheetCell({
                key: entry.key,
                label: entry.label,
                icon: entry.icon,
                pinned: state.pinned.includes(entry.key),
            }));
        }
        if (!entries.size) {
            grid.append(el('div', 'tt-dock-empty', '还没采集到快捷入口，先等扩展菜单加载完成'));
        }
        body.append(section('快捷入口 · 点按执行，长按固定', grid));

        if (state.picks.length) {
            const pickGrid = el('div', 'tt-dock-grid');
            for (const pick of state.picks) {
                const cell = makeSheetCell({
                    pick,
                    key: '',
                    label: pick.label || '悬浮件',
                    icon: { type: pick.icon ? 'fa' : 'text', value: pick.icon || '⚙' },
                    pinned: true,
                });
                const remove = el('button', 'tt-dock-remove', '×');
                remove.type = 'button';
                remove.dataset.action = 'remove-pick';
                remove.dataset.pick = pick.selector;
                remove.title = '移出底栏并恢复显示';
                cell.append(remove);
                pickGrid.append(cell);
            }
            body.append(section('已收纳的悬浮件 · 长按或无 × 可撤销', pickGrid));
        }

        const footer = el('div', 'tt-dock-footer');
        const pickBtn = el('button', 'tt-dock-action', '＋ 点选收纳悬浮件');
        pickBtn.type = 'button';
        pickBtn.dataset.action = 'pick';
        const toggle = el('button', 'tt-dock-action', state.enabled ? '停用底栏' : '启用底栏');
        toggle.type = 'button';
        toggle.dataset.action = 'toggle';
        const reset = el('button', 'tt-dock-action', '重置固定');
        reset.type = 'button';
        reset.dataset.action = 'reset';
        footer.append(pickBtn, toggle, reset);

        panel.append(header, body, footer);
        sheetEl.append(backdrop, panel);
    }

    function section(titleText, content) {
        const box = el('section', 'tt-dock-section');
        box.append(el('h4', 'tt-dock-section-title', titleText));
        box.append(content);
        return box;
    }

    function makeSheetCell(item) {
        const cell = el('button', 'tt-dock-cell');
        cell.type = 'button';
        if (item.pick) {
            cell.dataset.pick = item.pick.selector;
            cell.title = item.pick.label || '悬浮件';
        } else {
            cell.dataset.key = item.key;
            cell.title = item.label;
        }
        if (item.pinned) cell.classList.add('is-pinned');

        const glyph = el('div', 'tt-dock-cell-icon');
        glyph.append(chipGlyph(item.icon));
        const label = el('div', 'tt-dock-cell-label', item.label);
        cell.append(glyph, label);

        bindLongPress(cell, () => {
            if (item.pick) {
                removePick(item.pick.selector);
            } else if (item.key) {
                togglePin(item.key);
            }
        });
        return cell;
    }

    function onSheetClick(event) {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const action = target.closest('[data-action]')?.dataset.action;
        if (action === 'close') {
            closeSheet();
            return;
        }
        if (action === 'remove-pick') {
            event.stopPropagation();
            removePick(target.closest('[data-action="remove-pick"]').dataset.pick);
            return;
        }
        if (action === 'pick') {
            closeSheet();
            togglePickMode(true);
            return;
        }
        if (action === 'toggle') {
            state.enabled = !state.enabled;
            saveState();
            renderBar();
            renderSheet();
            return;
        }
        if (action === 'reset') {
            state.pinned = [];
            state.usage = {};
            saveState();
            renderBar();
            renderSheet();
            toast('已重置');
            return;
        }

        const cell = target.closest('.tt-dock-cell');
        if (!cell) return;
        if (cell.dataset.pick) {
            runPick(cell.dataset.pick);
        } else if (cell.dataset.key) {
            runEntry(cell.dataset.key);
        }
        closeSheet();
    }

    /* ───────────────────────── 刷新 ───────────────────────── */

    function refresh() {
        if (!document.getElementById('form_sheld')) {
            return;
        }
        entries = collectEntries();
        applyPicks();
        renderBar();
        renderInline();
        if (sheetEl?.classList.contains('is-open')) renderSheet();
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
        menuObserver.observe(menu, { childList: true, subtree: true, attributes: true, attributeFilter: ['id', 'class'] });
        refresh();
    }

    /* ───────────────────────── 启动 ───────────────────────── */

    async function start() {
        if (started) return;
        started = true;

        await loadState();
        ensureBar();
        ensureInline();
        refresh();
        watchMenu();
        applyPicks();

        // 输入框/表单在移动端会隐藏，底栏跟着一起收，避免占掉键盘空间
        const chat = document.getElementById('chat');
        if (chat) {
            const sync = () => document.getElementById(BAR_ID)?.classList.toggle('is-typing', chat.hasAttribute('data-tt-text-focus'));
            new MutationObserver(sync).observe(chat, { attributes: true, attributeFilter: ['data-tt-text-focus'] });
        }

        // 旋转、窗口变化时重排（TT 会派发 tt-window-changed）
        window.addEventListener('tt-window-changed', scheduleRefresh);
        window.addEventListener('resize', scheduleRefresh);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => void start(), { once: true });
    } else {
        void start();
    }
})();
