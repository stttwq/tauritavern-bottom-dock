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
    const CLEAN_STYLE_ID = 'tt-dock-clean-style';

    const DEFAULT_STATE = {
        added: [],      // 已收进面板的魔棒项 key
        usage: {},      // key -> 次数
        picks: [],      // 已收纳的悬浮件
        cleans: [],     // 主页净化：被隐藏的装饰元素（版本号、欢迎页这类）
    };

    let state = normalizeState(null);
    let entries = new Map();
    let keyIndex = new Map();
    let wandHidden = new Set();
    let menuObserver = null;
    let refreshTimer = 0;
    let saveTimer = 0;
    let picking = false;
    let pickMode = 'pick';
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

    const IGNORED_TAGS = new Set([
        'SCRIPT', 'STYLE', 'TEMPLATE', 'LINK', 'META', 'INPUT',
        'DIALOG', 'SVG', 'CANVAS', 'IFRAME', 'VIDEO', 'AUDIO',
    ]);

    /** 元素当前是否被隐藏（自己收起来的不算，它只是被我们藏了，仍然可用）。 */
    function isHiddenNow(node) {
        if (!node?.tagName) return true;
        if (node.hidden === true || node.hasAttribute?.('hidden')) return true;
        if (String(node.getAttribute?.('aria-hidden') || '').toLowerCase() === 'true') return true;
        if (node.dataset?.ttDockHidden === '1') return false;
        const cls = node.classList;
        if (cls?.contains?.('displayNone') || cls?.contains?.('hidden') || cls?.contains?.('qr--hidden')) return true;
        const inlineDisplay = String(node.style?.display || '').trim().toLowerCase();
        if (inlineDisplay === 'none') return true;
        if (String(node.style?.visibility || '').trim().toLowerCase() === 'hidden') return true;
        return false;
    }

    /** 深度优先遍历，可选穿透开放 Shadow DOM。visit 返回 false 表示不再往下走。 */
    function walkDeep(rootNode, visit, { includeShadow = false, maxDepth = 6 } = {}) {
        const step = (parent, depth) => {
            if (!parent || depth > maxDepth) return;
            if (includeShadow && parent.shadowRoot?.children) step(parent.shadowRoot, depth + 1);
            const children = parent.children ? Array.from(parent.children) : [];
            for (const child of children) {
                if (!child?.tagName) continue;
                if (visit(child, depth) === false) continue;
                step(child, depth + 1);
            }
        };
        step(rootNode, 0);
    }

    function isControl(node) {
        if (!node?.tagName) return false;
        const tag = node.tagName.toUpperCase();
        if (tag === 'BUTTON' || tag === 'A') return true;
        const role = String(node.getAttribute?.('role') || '').toLowerCase();
        if (role === 'button' || role === 'menuitem') return true;
        const cls = node.classList;
        return Boolean(
            cls?.contains?.('menu_button')
            || cls?.contains?.('interactable')
            || cls?.contains?.('qr--button'),
        );
    }

    /**
     * 找出真正绑了处理器的元素。
     * 开放 Shadow Host（千千结 #qqj-fab-host、两三事 #tmt-fab-host 这类）外层只是个壳，
     * 事件绑在 shadowRoot 里的 button 上，对着壳点 click 什么都不会发生。
     */
    function primaryControl(node) {
        if (node?.shadowRoot?.children) {
            const found = [];
            walkDeep(node.shadowRoot, sub => {
                if (isHiddenNow(sub)) return false;
                if (isControl(sub)) {
                    found.push(sub);
                    return false;
                }
                return true;
            }, { includeShadow: true, maxDepth: 4 });
            if (found.length) {
                return found.find(item => item.tagName === 'BUTTON') || found[0];
            }
        }
        if (isControl(node)) return node;
        const inner = [];
        walkDeep(node, sub => {
            if (isHiddenNow(sub)) return false;
            if (isControl(sub)) {
                inner.push(sub);
                return false;
            }
            return true;
        }, { includeShadow: true, maxDepth: 3 });
        return inner.length === 1 ? inner[0] : node;
    }

    /**
     * 完整的手指点击序列。只派发 click 会漏掉监听 pointerdown / mousedown 的悬浮球，
     * 而 Vue / React 写的球在合成 PointerEvent 上会调 setPointerCapture 抛 NotFoundError，所以先把它换成空函数。
     */
    function dispatchTap(target) {
        if (!target?.dispatchEvent) return false;
        const rect = typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
        const x = rect && rect.width ? Math.round(rect.left + rect.width / 2) : 0;
        const y = rect && rect.height ? Math.round(rect.top + rect.height / 2) : 0;

        const owns = (name) => Object.prototype.hasOwnProperty.call(target, name);
        const ownsSet = owns('setPointerCapture');
        const ownsRel = owns('releasePointerCapture');
        const prevSet = target.setPointerCapture;
        const prevRel = target.releasePointerCapture;
        try {
            target.setPointerCapture = () => {};
            target.releasePointerCapture = () => {};
        } catch {
            /* 只读属性，忽略 */
        }

        const fire = (Ctor, type, extra) => {
            if (typeof Ctor !== 'function') return;
            try {
                target.dispatchEvent(new Ctor(type, {
                    bubbles: true, cancelable: true, composed: true, ...extra,
                }));
            } catch {
                /* 单个事件失败不影响后续 */
            }
        };
        const point = { clientX: x, clientY: y };
        fire(window.PointerEvent, 'pointerdown', { ...point, button: 0, buttons: 1, isPrimary: true, pointerId: 1, pointerType: 'touch' });
        fire(window.MouseEvent, 'mousedown', { ...point, button: 0, buttons: 1 });
        fire(window.PointerEvent, 'pointerup', { ...point, button: 0, buttons: 0, isPrimary: true, pointerId: 1, pointerType: 'touch' });
        fire(window.MouseEvent, 'mouseup', { ...point, button: 0, buttons: 0 });
        try {
            target.click?.();
        } catch {
            /* 忽略 */
        }

        try {
            if (ownsSet) target.setPointerCapture = prevSet; else delete target.setPointerCapture;
            if (ownsRel) target.releasePointerCapture = prevRel; else delete target.releasePointerCapture;
        } catch {
            /* 忽略 */
        }
        return true;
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
        if (Array.isArray(value.cleans)) {
            next.cleans = value.cleans
                .map(item => {
                    if (!item || typeof item !== 'object') return null;
                    const smart = typeof item.smart === 'string' ? item.smart : '';
                    const selector = typeof item.selector === 'string' ? item.selector.trim() : '';
                    if (!smart && !selector) return null;
                    return {
                        key: typeof item.key === 'string' && item.key.trim()
                            ? item.key.trim()
                            : (smart ? `smart:${smart}` : `clean:${selector}`),
                        label: typeof item.label === 'string' ? item.label.slice(0, 12) : '',
                        smart,
                        selector: smart ? '' : selector,
                        fp: item.fp && typeof item.fp === 'object'
                            ? { tag: String(item.fp.tag || ''), text: String(item.fp.text || '').slice(0, 16) }
                            : null,
                    };
                })
                .filter(Boolean);
        }
        if (Array.isArray(value.picks)) {
            next.picks = value.picks
                .map(item => {
                    if (!item || typeof item !== 'object') return null;
                    const selector = typeof item.selector === 'string' ? item.selector.trim() : '';
                    const hostSelector = typeof item.hostSelector === 'string' ? item.hostSelector.trim() : '';
                    const key = typeof item.key === 'string' && item.key.trim()
                        ? item.key.trim()
                        : (hostSelector ? `shadow:${hostSelector}` : `sel:${selector}`);
                    if (!key) return null;
                    return {
                        key,
                        label: typeof item.label === 'string' ? item.label.slice(0, 12) : '',
                        icon: typeof item.icon === 'string' ? item.icon : '',
                        mode: item.mode === 'shadow' || item.mode === 'inline' || item.mode === 'css'
                            ? item.mode
                            : (hostSelector ? 'shadow' : 'css'),
                        selector,
                        hostSelector,
                        innerSelector: typeof item.innerSelector === 'string' ? item.innerSelector : '',
                        hideInner: Boolean(item.hideInner),
                        fp: item.fp && typeof item.fp === 'object'
                            ? {
                                tag: typeof item.fp.tag === 'string' ? item.fp.tag : '',
                                classes: Array.isArray(item.fp.classes)
                                    ? item.fp.classes.filter(name => typeof name === 'string').slice(0, 4)
                                    : [],
                                text: typeof item.fp.text === 'string' ? item.fp.text.slice(0, 16) : '',
                            }
                            : null,
                    };
                })
                .filter(Boolean);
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
        const right = document.getElementById('rightSendForm');
        const host = right || document.getElementById('send_form') || document.getElementById('form_sheld');
        let trigger = document.getElementById(TRIGGER_ID);

        if (trigger) {
            // 被页面重建挪走 / 挪进别的容器 → 搬回发送键左侧
            if (host && trigger.parentElement !== host) {
                if (right) right.insertBefore(trigger, right.firstElementChild);
                else host.append(trigger);
            }
            // 有了真实底栏就摘掉悬浮态；仍在没有底栏的页面（列表页、设置页）就贴边浮着
            trigger.classList.toggle('is-floating', trigger.parentElement !== host);
            // 万一被某条记录或别的扩展藏了，恢复自己（内联 important 压过任何样式表规则）
            trigger.style.setProperty('display', 'flex', 'important');
            trigger.style.setProperty('visibility', 'visible', 'important');
            return trigger;
        }

        trigger = el('button', 'tt-dock-trigger');
        trigger.type = 'button';
        trigger.id = TRIGGER_ID;
        trigger.style.setProperty('display', 'flex', 'important');
        trigger.style.setProperty('visibility', 'visible', 'important');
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

        if (right) right.insertBefore(trigger, right.firstElementChild);
        else if (host) host.append(trigger);
        else {
            // 没有底栏的页面（聊天列表、设置）也要有入口：贴右下角浮着
            trigger.classList.add('is-floating');
            document.body.append(trigger);
        }
        return trigger;
    }

    /**
     * 看门狗：底栏被页面重建、图标被挪走/藏掉时，1.2s 内搬回来或重做。
     * 图标是唯一入口，丢了整个扩展等于不存在，所以这条必须常驻。
     */
    let triggerWatchdog = null;
    let triggerTick = 0;

    function watchTrigger() {
        if (triggerWatchdog) return;
        triggerWatchdog = setInterval(() => {
            try {
                // 净化不依赖底栏：列表页、设置页都要生效
                applyCleans();
                const host = document.getElementById('rightSendForm')
                    || document.getElementById('send_form')
                    || document.getElementById('form_sheld');
                const trigger = document.getElementById(TRIGGER_ID);
                const adrift = trigger && (host ? trigger.parentElement !== host : trigger.parentElement !== document.body);
                if (!trigger || adrift || getComputedStyle(trigger).display === 'none') {
                    ensureTrigger();
                }
                // 顺带补一次隐藏：MutationObserver 在个别 WebView 里会漏掉重建，
                // 宁可每 1.2s 对一次账，也不要让收纳过的控件自己冒出来
                applyPicks();
                // 每三轮（约 3.6s）复查一次：记录瞄错了节点就把可见的那颗顶上
                triggerTick += 1;
                if (triggerTick % 3 === 1) {
                    for (const pick of state.picks) confirmHidden(pick);
                }
            } catch {
                /* 看门狗自己不能抛 */
            }
        }, 1200);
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
        const titleText = popView === 'dock' ? '收纳' : popView === 'clean' ? '净化' : '添加到收纳';
        const title = el('div', 'tt-dock-title', titleText);
        const count = popView === 'clean'
            ? state.cleans.length
            : state.added.length + state.picks.length;
        title.append(el('span', 'tt-dock-count', String(count)));
        const close = el('button', 'tt-dock-close', '×');
        close.type = 'button';
        close.dataset.action = 'close';
        close.title = '关闭';
        header.append(title, close);

        const body = el('div', 'tt-dock-body');
        if (popView === 'dock') body.append(...dockSections());
        else if (popView === 'clean') body.append(...cleanSections());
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
            const clean = el('button', 'tt-dock-action', '净化主页');
            clean.type = 'button';
            clean.dataset.action = 'view-clean';
            footer.append(clean);
            if (state.picks.length) {
                const reset = el('button', 'tt-dock-action', '全部放回');
                reset.type = 'button';
                reset.dataset.action = 'release-picks';
                reset.title = '把所有悬浮件恢复显示';
                footer.append(reset);
            }
        } else if (popView === 'clean') {
            const back = el('button', 'tt-dock-action', '← 返回');
            back.type = 'button';
            back.dataset.action = 'view-dock';
            const auto = el('button', 'tt-dock-action', '自动清理');
            auto.type = 'button';
            auto.dataset.action = 'auto-clean';
            auto.title = '隐藏顶部版本号与默认欢迎页';
            const pick = el('button', 'tt-dock-action', '点选隐藏');
            pick.type = 'button';
            pick.dataset.action = 'pick-clean';
            pick.title = '点页面上任何想隐藏的东西';
            footer.append(back, auto, pick);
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
                    pick: pick.key,
                    label: pick.label || '悬浮件',
                    icon: { type: pick.icon ? 'fa' : 'text', value: pick.icon || '⚙' },
                });
                if (!pickAvailable(pick)) {
                    cell.classList.add('is-off');
                    cell.title = `${pick.label || '悬浮件'} · 不在当前页面`;
                }
                cell.append(removeButton({ pick: pick.key }));
                grid.append(cell);
            }
            out.push(section('悬浮件 · 点按执行，× 恢复显示', grid));
        }
        return out;
    }

    function cleanSections() {
        const out = [];
        if (!state.cleans.length) {
            out.push(el('div', 'tt-dock-empty',
                '这一页只藏装饰，不动按钮。点下面的「自动清理」收起版本号和默认欢迎页；或「点选隐藏」手点。'));
            return out;
        }
        const grid = el('div', 'tt-dock-grid');
        for (const item of state.cleans) {
            const cell = makeCell({
                clean: item.key,
                label: item.label || '元素',
                icon: { type: 'text', value: item.smart ? '✦' : '◻' },
            });
            const live = cleanTargets(item).length > 0;
            if (!live) {
                cell.classList.add('is-off');
                cell.title = `${item.label || '元素'} · 当前页面没找到`;
            }
            cell.append(removeButton({ clean: item.key }));
            grid.append(cell);
        }
        out.push(section('已隐藏 · × 恢复显示', grid));

        const all = el('button', 'tt-dock-action', '全部恢复');
        all.type = 'button';
        all.dataset.action = 'release-cleans';
        const wrap = el('div', 'tt-dock-grid');
        wrap.append(all);
        out.push(section('恢复', wrap));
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

        // 兜底：扫描页面上挂着的悬浮件与输入区按钮
        const floating = allCandidates();
        const floatGrid = el('div', 'tt-dock-grid');
        for (const cand of floating) {
            if (state.picks.some(item => item.key === cand.key)) continue;
            const cell = makeCell({
                label: cand.label,
                icon: { type: cand.icon ? 'fa' : 'text', value: cand.icon || '◻' },
                candidate: cand,
            });
            cell.title = cand.key;
            floatGrid.append(cell);
        }
        if (!floatGrid.children.length) {
            floatGrid.append(el('div', 'tt-dock-empty', '没扫描到未收纳的悬浮件 / 输入区按钮'));
        }
        out.push(section('页面悬浮层与输入区 · 点一下收进来', floatGrid, '含 Shadow DOM 里的球、贴在输入框上的胶囊'));

        return out;
    }

    function removeButton(data) {
        const remove = el('button', 'tt-dock-remove', '×');
        remove.type = 'button';
        remove.dataset.action = data.clean ? 'remove-clean' : data.pick ? 'remove-pick' : 'remove-entry';
        if (data.clean) remove.dataset.clean = data.clean;
        else if (data.pick) remove.dataset.pick = data.pick;
        else remove.dataset.key = data.key;
        remove.title = '放回';
        return remove;
    }

    function makeCell(item) {
        const cell = el('button', 'tt-dock-cell');
        cell.type = 'button';

        if (item.clean) {
            cell.dataset.clean = item.clean;
            cell.title = item.label;
        } else if (item.pick) {
            cell.dataset.pick = item.pick;
            cell.title = item.label;
        } else if (item.candidate) {
            cell.dataset.floating = '1';
            cell.__cand = item.candidate;
        } else if (item.key) {
            cell.dataset.key = item.key;
            cell.title = item.label;
        }
        if (item.add) cell.classList.add('is-add');

        const glyph = el('div', 'tt-dock-cell-icon');
        glyph.append(chipGlyph(item.icon));
        const label = el('div', 'tt-dock-cell-label', item.label);
        cell.append(glyph, label);

        // 只留一个长按：报诊断，绝不在这里删记录（删记录会把控件当场放回去）
        if (item.pick) bindLongPress(cell, () => diagnosePick(item.pick));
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
        if (action === 'view-clean') {
            popView = 'clean';
            renderPop();
            positionPop();
            return;
        }
        if (action === 'auto-clean') {
            autoClean();
            return;
        }
        if (action === 'release-cleans') {
            event.stopPropagation();
            releaseCleans();
            return;
        }
        if (action === 'remove-clean') {
            event.stopPropagation();
            removeClean(actionEl.dataset.clean);
            return;
        }
        if (action === 'pick-clean') {
            closePop();
            togglePickMode(true, 'clean');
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
        if (action === 'release-picks') {
            event.stopPropagation();
            releaseAllPicks();
            return;
        }

        const cell = target.closest('.tt-dock-cell');
        if (!cell) return;

        if (cell.__cand) {
            const pick = pickFromCandidate(cell.__cand);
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

    /** 控件当前长什么样：尺寸、子节点数、shadow 内容数，用来判断"点下去有没有反应"。 */
    function widgetSignature(node) {
        if (!node?.isConnected) return null;
        const rect = typeof node.getBoundingClientRect === 'function'
            ? node.getBoundingClientRect()
            : { width: 0, height: 0 };
        return {
            w: Math.round(rect.width || 0),
            h: Math.round(rect.height || 0),
            kids: node.childElementCount || 0,
            shadowKids: node.shadowRoot ? node.shadowRoot.querySelectorAll('*').length : 0,
        };
    }

    function widgetChanged(node, before) {
        const now = widgetSignature(node);
        if (!now || !before) return false;
        return Math.abs(now.w - before.w) > 6
            || Math.abs(now.h - before.h) > 6
            || Math.abs(now.kids - before.kids) > 0
            || Math.abs(now.shadowKids - before.shadowKids) > 2;
    }

    /** Shadow 里真正该点的那个启动钮：先认 aria-label / title，再退回记录里的内部选择器。 */
    function shadowClickTarget(pick, host) {
        const root = host?.shadowRoot;
        if (!root) return null;
        const label = pick.label || '';
        const tries = [];
        if (pick.clickSelector) tries.push(pick.clickSelector);
        if (label) tries.push(`[aria-label="${label}"]`, `[title="${label}"]`, `[title*="${label}"]`);
        if (pick.innerSelector) tries.push(pick.innerSelector);
        for (const sel of tries) {
            try {
                const node = root.querySelector(sel);
                if (node) return node;
            } catch {
                /* 选择器写坏了，换下一个 */
            }
        }
        return null;
    }

    /** 控件自己有没有"开着"的开关：data-open / aria-expanded 这类属性最可靠，比猜尺寸强。 */
    function openFlagOf(host) {
        const root = host?.shadowRoot;
        if (!root) return null;
        const node = root.querySelector('[data-open]') || root.querySelector('[aria-expanded]');
        if (!node) return null;
        const attr = node.hasAttribute('data-open') ? 'data-open' : 'aria-expanded';
        return { node, attr };
    }

    function flagOpen(flag) {
        if (!flag?.node?.isConnected) return false;
        const value = flag.node.getAttribute(flag.attr);
        return flag.attr === 'data-open' ? value === '1' : value === 'true' || value === '1';
    }

    /** 它真的被点开了：把藏起来的宿主放出来，并挂起隐藏，直到它收起。 */
    function revealOpened(pick, targets) {
        const open = new Set([...targets]);
        for (const wrap of safeQueryAll(pick.wrap)) open.add(wrap);
        revealHold.add(pick.key);
        applyPicks();   // 先把这条记录的 CSS 规则摘掉，不然内联还原了、样式表还压着
        for (const item of open) inlineShow(item);
    }

    /** 点击后的一小段窗口里，聊天区之外有没有新东西挂上来（很多面板是挂到 body 上的）。 */
    function watchForeignMount(ms) {
        if (typeof MutationObserver !== 'function') return Promise.resolve(false);
        return new Promise(resolve => {
            let mounted = false;
            const observer = new MutationObserver(records => {
                if (mounted) return;
                for (const record of records) {
                    for (const added of record.addedNodes || []) {
                        if (added.nodeType !== 1) continue;
                        if (added.closest?.('#chat') || added.id === 'chat') continue;
                        mounted = true;
                        return;
                    }
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
            setTimeout(() => {
                observer.disconnect();
                resolve(mounted);
            }, ms);
        });
    }

    /** 控件用自己的开合属性（data-open / aria-expanded）时，就盯着那个属性：关掉才藏回去。 */
    function watchFlagClosed(pick, host, flag) {
        let ticks = 0;
        const timer = setInterval(() => {
            ticks += 1;
            if (!state.picks.includes(pick) || !host?.isConnected) {
                clearInterval(timer);
                revealHold.delete(pick.key);
                return;
            }
            if (!flagOpen(openFlagOf(host)) || ticks > 90) {
                clearInterval(timer);
                revealHold.delete(pick.key);
                applyPicks();
            }
        }, 400);
    }

    /** 控件开着就让它开着；变回原样（或超过 30 秒）再按记录藏回去。 */
    function watchUntilClosed(pick, anchor, before) {
        let ticks = 0;
        const timer = setInterval(() => {
            ticks += 1;
            if (!state.picks.includes(pick) || !anchor?.isConnected) {
                clearInterval(timer);
                revealHold.delete(pick.key);
                return;
            }
            const idle = !widgetChanged(anchor, before);
            if (idle || ticks > 20) {
                clearInterval(timer);
                revealHold.delete(pick.key);
                applyPicks();
            }
        }, 700);
    }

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

    function runPick(key) {
        const pick = state.picks.find(item => item.key === key);
        if (!pick) {
            toast('这条收纳记录已经失效');
            return;
        }
        const node = resolvePick(pick);
        const targets = hideTargetsOf(pick);
        // 被我们收起来的控件，本来就不该在屏幕上"看得见"：要点的就是它藏起来的那份
        let clickNode = node || targets[0] || null;
        if (pick.mode === 'shadow') {
            for (const host of safeQueryAll(pick.hostSelector)) {
                const trigger = shadowClickTarget(pick, host);
                if (trigger) {
                    clickNode = trigger;
                    break;
                }
            }
        }
        if (!clickNode) {
            toast(`「${pick.label || '控件'}」不在当前页面，长按可放回`);
            return;
        }
        if (!targets.length && !isPageVisible(clickNode)) {
            // 节点还在，但被当前页面的容器藏着（比如主页面上的控制台在对话页是加载不出来的）
            toast(`「${pick.label || '控件'}」只在它原来的页面有效`);
            return;
        }

        const anchor = targets[0] || clickNode;
        const host = pick.mode === 'shadow' ? (safeQueryAll(pick.hostSelector)[0] || null) : null;
        const signature = widgetSignature(anchor);
        const ctl = primaryControl(clickNode) || clickNode;

        // 第一枪：保持隐藏直接派发。多数控件吃这一套，屏幕上什么都不用露。
        const probe = watchForeignMount(450);
        dispatchTap(ctl);
        setTimeout(async () => {
            const foreignMounted = await probe;
            if (!state.picks.includes(pick)) return;
            if (flagOpen(openFlagOf(host))) {
                // 它有自己的开合开关，已经开了：放着，等它关掉再藏
                revealOpened(pick, targets);
                watchFlagClosed(pick, host, openFlagOf(host));
                return;
            }
            if (widgetChanged(anchor, signature)) {
                // 点开了：把宿主放出来让它真的看得见，等它收起再藏回去
                revealOpened(pick, targets);
                watchUntilClosed(pick, anchor, signature);
                return;
            }
            if (foreignMounted) {
                // 面板挂到别处去了（body 级弹层）：说明第一枪已经生效，球本身不需要露出来，
                // 直接按记录藏回去，面板在它自己的容器里继续留着
                revealHold.delete(pick.key);
                applyPicks();
                return;
            }
            // 第二枪：有的控件要真在屏幕上才认手指，把目标和宿主一起还原后再派发一次
            const reveal = new Set([...targets]);
            for (const wrap of safeQueryAll(pick.wrap)) reveal.add(wrap);
            revealHold.add(pick.key);
            applyPicks();
            for (const item of reveal) inlineShow(item);
            setTimeout(() => {
                dispatchTap(ctl);
                setTimeout(() => {
                    if (!state.picks.includes(pick)) {
                        revealHold.delete(pick.key);
                        return;
                    }
                    if (flagOpen(openFlagOf(host))) {
                        watchFlagClosed(pick, host, openFlagOf(host));
                    } else if (widgetChanged(anchor, signature)) {
                        watchUntilClosed(pick, anchor, signature);
                    } else {
                        revealHold.delete(pick.key);
                        applyPicks();
                    }
                }, 700);
            }, 90);
        }, 500);
    }

    /**
     * 实际要藏/要临时放出来的节点（可能有多份）。
     * strict = 只认记录里的选择器，不做指纹猜测：藏错一个按钮比少藏一个严重得多，
     * 宁可让控制台之类的东西重新露出来，也不能靠"同标签同 class"把旁边的按钮一起藏掉。
     */
    function hideTargetsOf(pick, strict = true) {
        void strict;
        if (pick.mode !== 'shadow') return resolvePickAll(pick, { strict });
        const out = [];
        for (const host of safeQueryAll(pick.hostSelector)) {
            if (!host?.shadowRoot) continue;
            if (pick.hideInner) {
                const inner = safeShadowQuery(host.shadowRoot, pick.innerSelector);
                if (inner) out.push(inner);
            } else {
                out.push(host);
            }
        }
        if (out.length) return out;
        const node = resolvePick(pick);
        if (node) return [node];
        return shadowTargetsLoose(pick);
    }

    /**
     * 宿主选择器失效（宿主挪位/重建、id 不稳）时，逐个打开页面上的 shadowRoot 找内部那颗球。
     * 代价高，只在精确解析落空时跑。
     */
    function shadowTargetsLoose(pick) {
        return shadowFindings(pick).map(item => item.target);
    }

    /** 放宽查找的原始结果：既给出该藏谁，也给出它所在的那层 shadow 宿主。 */
    function shadowFindings(pick) {
        const out = [];
        const seen = new Set();
        const inner = pick.innerSelector || pick.selector;
        const matchIn = root => {
            if (!inner) return [];
            try {
                return [...root.querySelectorAll(inner)];
            } catch {
                return [];
            }
        };
        const walk = (root, depth) => {
            if (!root?.querySelectorAll || depth > 5) return;
            for (const node of root.querySelectorAll('*')) {
                const sr = node.shadowRoot;
                if (!sr) continue;
                for (const hit of matchIn(sr)) {
                    const target = pick.hideInner ? hit : node;
                    if (!seen.has(target)) {
                        seen.add(target);
                        out.push({ target, host: node });
                    }
                }
                walk(sr, depth + 1);
            }
        };
        walk(document, 0);
        return out;
    }

    function hideTargetOf(pick) {
        return hideTargetsOf(pick)[0] || null;
    }

    function safeQuery(selector) {
        if (!selector) return null;
        try {
            return document.querySelector(selector);
        } catch {
            return null;
        }
    }

    function safeShadowQuery(root, selector) {
        if (!root || !selector) return null;
        try {
            return root.querySelector(selector);
        } catch {
            return null;
        }
    }

    function safeQueryAll(selector) {
        if (!selector) return [];
        try {
            return [...document.querySelectorAll(selector)];
        } catch {
            return [];
        }
    }

    /** 按记录找回节点：选择器 → Shadow 宿主 + 内路径 → key → 指纹。全部命中项都返回（插件可能重建了多份）。 */
    function resolvePickAll(pick, opts = {}) {
        if (!pick) return [];
        const strict = opts.strict === true;
        const out = [];
        const push = node => {
            if (node && !out.includes(node)) out.push(node);
        };

        if (pick.mode === 'shadow') {
            for (const host of safeQueryAll(pick.hostSelector)) {
                if (!host?.shadowRoot) continue;
                push(safeShadowQuery(host.shadowRoot, pick.innerSelector)
                    || safeShadowQuery(host.shadowRoot, pick.selector)
                    || primaryControl(host));
            }
        }
        for (const node of safeQueryAll(pick.selector)) push(node);
        if (out.length || strict) return out;

        for (const cand of allCandidates()) {
            if (cand.key === pick.key) push(cand.node);
        }
        if (out.length) return out;

        const fp = pick.fp;
        if (fp?.tag) {
            let nodes = [];
            try {
                nodes = [...document.querySelectorAll(fp.tag)];
            } catch {
                nodes = [];
            }
            for (const node of nodes) {
                if (node === document.body || node === document.documentElement) continue;
                // 指纹兜底绝不能碰到扩展自己的东西和酒馆的核心控件
                if (isProtectedChrome(node)) continue;
                if (fp.classes.length && !fp.classes.every(name => node.classList.contains(name))) continue;
                if (fp.text && !cleanText(node).includes(fp.text)) continue;
                if (!fp.text && !fp.classes.length) continue;   // 没特征就别猜，猜错会把别的按钮藏掉
                // 指纹可能命中外层大容器，只认像按钮/浮球的那些
                if (isContainerLike(node)) continue;
                if (!isSmallControl(node) && !floatingGeometry(node)) continue;
                push(node);
            }
        }
        return out;
    }

    function resolvePick(pick) {
        return resolvePickAll(pick)[0] || null;
    }

    function pickAvailable(pick) {
        const targets = hideTargetsOf(pick);
        if (!targets.length) return false;
        return targets.some(node => isPageVisible(node));
    }

    /** 节点在当前页面是否真的可见（不是被别的页面容器藏起来的）。 */
    function isPageVisible(node) {
        if (!node?.isConnected) return false;
        let current = node;
        while (current && current.nodeType === 1) {
            const style = styleOf(current);
            if (style && (style.display === 'none' || style.visibility === 'hidden')) {
                // 自己被我们藏起来的那层不算数，要看它上面的容器是否还在
                if (!(current === node && node.dataset?.ttDockHidden === '1')) return false;
            }
            if (current === document.body) break;
            current = current.parentElement || current.getRootNode?.()?.host || null;
        }
        return true;
    }

    /**
     * 点之前先把节点临时"复活"：display 恢复，但保持 visibility:hidden + pointer-events:none，
     * 这样布局在、事件在，但不会闪一下。之后由 applyPicks() 重新隐藏。
     */
    function revealForClick(node) {
        const saved = {
            display: [node.style.getPropertyValue('display'), node.style.getPropertyPriority('display')],
            visibility: [node.style.getPropertyValue('visibility'), node.style.getPropertyPriority('visibility')],
            pointerEvents: [node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events')],
        };
        node.style.setProperty('display', 'block', 'important');
        node.style.setProperty('visibility', 'hidden', 'important');
        node.style.setProperty('pointer-events', 'none', 'important');

        let done = false;
        return () => {
            if (done) return;
            done = true;
            for (const [prop, value] of Object.entries(saved)) {
                node.style.removeProperty(prop);
                if (value[0]) node.style.setProperty(prop, value[0], value[1] || '');
            }
            applyPicks();
        };
    }

    /* ───────────────────────── 点选收纳 ───────────────────────── */

    const RANDOM_ID = /[0-9a-f]{8,}/iu;

    /**
     * 生成"能跨页面重建存活"的选择器：
     * 优先稳定 id；否则用 tag + 稳定 class，并且遇到最近的稳定 id 祖先就停下、以它为锚，
     * 这样插件重建节点时（哪怕同层兄弟顺序变了）还能命中。
     */
    function cssPath(node) {
        if (!node?.tagName) return '';
        const stableId = id => Boolean(id)
            && /^[A-Za-z][\w-]*$/u.test(id)
            && !RANDOM_ID.test(id)
            && !/[0-9]{4,}/u.test(id);
        if (stableId(node.id)) return `#${node.id}`;

        const parts = [];
        let current = node;
        for (let depth = 0; current && current.nodeType === 1 && depth < 6; depth += 1) {
            if (current === document.body || current === document.documentElement) break;
            if (depth > 0 && stableId(current.id)) {
                parts.unshift(`#${current.id}`);
                break;
            }
            let part = current.tagName.toLowerCase();
            const classes = [...current.classList]
                .filter(name => /^[A-Za-z][\w-]*$/u.test(name) && !RANDOM_ID.test(name) && !/[0-9]{4,}/u.test(name))
                .slice(0, 2);
            if (classes.length) part += `.${classes.join('.')}`;
            const parent = current.parentElement;
            if (parent) {
                const same = [...parent.children].filter(child => child.tagName === current.tagName);
                if (same.length > 1) part += `:nth-of-type(${same.indexOf(current) + 1})`;
            }
            parts.unshift(part);
            current = parent;
        }
        return parts.join(' > ');
    }

    function cleanText(node) {
        return String(node.textContent || '').replace(/\s+/gu, ' ').trim();
    }

    function stableClasses(node) {
        return [...node.classList]
            .filter(name => /^[A-Za-z][\w-]*$/u.test(name) && !RANDOM_ID.test(name))
            .slice(0, 3);
    }

    function floatingIcon(node) {
        const glyph = node.querySelector ? node.querySelector('i, svg') : null;
        return [...(glyph?.classList ?? [])]
            .find(name => name.startsWith('fa-') && !/^fa-(fw|solid|regular|brands)$/u.test(name)) || '';
    }

    const KNOWN_HOST_LABELS = {
        'bbs-app-host': '柏宝书',
        'bbi-app-host': '柏宝绘',
        'qqj-fab-host': '千千结',
        'tmt-fab-host': '两三事',
        'tmt-card-fab-host': '两三事·随卡',
    };

    /** 这些宿主的 Shadow DOM 里还有面板/画布，整块藏掉会把面板一起藏了，只能藏里面的球。 */
    const PANEL_HOST_IDS = new Set(['bbs-app-host', 'bbi-app-host']);

    function nodeTagName(node) {
        const cls = stableClasses(node)[0];
        return cls ? `${node.tagName.toLowerCase()}.${cls}` : node.tagName.toLowerCase();
    }

    function floatingLabel(node, shadowHost) {
        const raw = node.getAttribute?.('aria-label') || node.getAttribute?.('title') || cleanText(node);
        const trimmed = String(raw || '').trim();
        if (trimmed) return trimmed.slice(0, 10);
        const known = KNOWN_HOST_LABELS[node.id] || (shadowHost ? KNOWN_HOST_LABELS[shadowHost.id] : '');
        if (known) return known;
        return (node.id || shadowHost?.id || nodeTagName(node)).slice(0, 10);
    }

    /** 浮层指纹：选择器失效时按 标签 + 稳定 class + 短文本 找回。 */
    function fingerprint(node) {
        return {
            tag: node.tagName.toLowerCase(),
            classes: stableClasses(node),
            text: cleanText(node).slice(0, 16),
        };
    }

    function pickFromCandidate(cand) {
        if (!cand?.node) return null;
        const node = cand.node;
        const root = node.getRootNode?.();
        const shadowHost = cand.shadowHost || (root && root.host ? root.host : null);
        const base = {
            key: cand.key,
            label: cand.label || '悬浮件',
            icon: cand.icon || '',
            fp: fingerprint(node),
        };
        if (shadowHost) {
            // Shadow 内部：document 级 CSS 打不进去（样式隔离），只能记宿主 + 内部路径，靠内联隐藏
            return {
                ...base,
                mode: 'shadow',
                selector: '',
                hostSelector: cssPath(shadowHost),
                innerSelector: cssPath(node),
                hideInner: Boolean(cand.hideInner),
            };
        }
        return { ...base, mode: 'css', selector: cssPath(node) };
    }

    /* ───────────────────────── 悬浮件扫描 ───────────────────────── */

    const FLOAT_SKIP_IDS = new Set([
        'sheld', 'chat', 'form_sheld', 'send_form', 'leftSendForm', 'rightSendForm', 'send_textarea',
        'top-bar', 'top-settings-holder', 'extensionsMenu', 'options', 'movingDivs',
        'toast-container', 'loader', 'left-nav-panel', 'right-nav-panel',
        'character_popup', 'world_popup',
        TRIGGER_ID, POP_ID, HINT_ID, TOAST_ID,
    ]);
    const FLOAT_SKIP_CLASSES = ['popup', 'drawer', 'drawer-content', 'toast', 'modal-mask', 'list-group'];

    function blockedFloating(node) {
        const id = String(node.id || '');
        if (FLOAT_SKIP_IDS.has(id) || id.startsWith('tt-dock')) return true;
        const role = String(node.getAttribute?.('role') || '').toLowerCase();
        if (role === 'dialog' || role === 'alertdialog') return true;
        if (String(node.getAttribute?.('aria-modal') || '').toLowerCase() === 'true') return true;
        return FLOAT_SKIP_CLASSES.some(name => node.classList?.contains?.(name));
    }

    function styleOf(node) {
        try {
            return getComputedStyle(node);
        } catch {
            return null;
        }
    }

    function effectivePosition(node, style) {
        const inline = String(node.style?.position || '').trim().toLowerCase();
        if (inline) return inline;
        return String(style?.position || '').trim().toLowerCase();
    }

    function boxSize(node) {
        let w = Number(node.offsetWidth) || 0;
        let h = Number(node.offsetHeight) || 0;
        if (!w || !h) {
            const rect = node.getBoundingClientRect?.();
            if (rect) {
                w = w || rect.width;
                h = h || rect.height;
            }
        }
        if (!w) w = parseFloat(String(node.style?.width || '')) || 0;
        if (!h) h = parseFloat(String(node.style?.height || '')) || 0;
        return { w, h };
    }

    /** 悬浮球 / 小方块 / 横条胶囊 / 竖条胶囊；大面板和模态框一律不收。 */
    function floatingGeometry(node) {
        const { w, h } = boxSize(node);
        if (w < 16 || h < 16) return false;
        const vw = Math.max(320, Number(window.visualViewport?.width || window.innerWidth || 1200));
        const vh = Math.max(480, Number(window.visualViewport?.height || window.innerHeight || 800));
        if (w <= 148 && h <= 148) return true;
        if (w <= Math.min(340, Math.round(vw * 0.72)) && h <= 76) return true;
        if (w <= 76 && h <= Math.min(260, Math.round(vh * 0.48))) return true;
        return false;
    }

    function coversViewport(node) {
        const rect = node.getBoundingClientRect?.();
        if (!rect) return false;
        const vw = window.innerWidth || 400;
        const vh = window.innerHeight || 800;
        return rect.width >= vw * 0.9 && rect.height >= vh * 0.9;
    }

    function floatingKey(node, shadowHost) {
        const id = String(node.id || '').trim();
        if (id && /^[A-Za-z][\w-]*$/u.test(id) && !RANDOM_ID.test(id)) return `id:${id.slice(0, 120)}`;
        const cls = stableClasses(node).slice().sort().join('.');
        const text = String(
            node.getAttribute?.('aria-label') || node.getAttribute?.('title') || cleanText(node) || '',
        ).replace(/\s+/gu, '').slice(0, 16);
        const inner = `sig:${node.tagName.toLowerCase()}|${cls}|${text}`.slice(0, 150);
        if (shadowHost) {
            const hostId = String(shadowHost.id || '').trim();
            const hostKey = hostId && !RANDOM_ID.test(hostId)
                ? `id:${hostId.slice(0, 60)}`
                : `tag:${shadowHost.tagName.toLowerCase()}`;
            return `shadow:${hostKey}::${inner}`.slice(0, 210);
        }
        return inner;
    }

    function inspectFloating(node, { allowAbsolute = false, shadowHost = null } = {}) {
        if (!node?.tagName) return null;
        const tag = node.tagName.toUpperCase();
        if (IGNORED_TAGS.has(tag) || tag === 'HEAD' || tag === 'BODY') return null;
        if (tag === 'HEADER' || tag === 'NAV' || tag === 'FOOTER') return null;
        if (blockedFloating(node)) return null;
        if (node.dataset?.ttDockHidden === '1') return null;   // 已经被我们收起来了
        if (isHiddenNow(node)) return null;

        const style = styleOf(node);
        const pos = effectivePosition(node, style);
        if (pos !== 'fixed' && !(allowAbsolute && pos === 'absolute')) return null;

        // pointer-events:none 的壳本身点不到，但当它是透明的 fixed 壳时会继续往下找真正的球
        const pe = String(node.style?.pointerEvents || style?.pointerEvents || '').trim().toLowerCase();
        if (pe === 'none') return null;

        const opacity = style?.opacity;
        if (opacity !== '' && opacity != null && Number(opacity) === 0) return null;

        if (!floatingGeometry(node)) return null;

        const key = floatingKey(node, shadowHost);
        if (!key) return null;
        return {
            node,
            key,
            label: floatingLabel(node, shadowHost),
            icon: floatingIcon(node),
            shadowHost,
            // Shadow 里的球：默认连宿主一起藏（壳就是球本身）；带面板的宿主只藏球
            hideInner: Boolean(shadowHost) && PANEL_HOST_IDS.has(String(shadowHost.id || '')),
        };
    }

    /**
     * 扫描页面上挂着的悬浮件。
     * - 穿透开放 Shadow DOM（千千结 / 两三事 / 柏宝书这类球在 shadowRoot 里）
     * - 穿透透明 fixed 壳（pointer-events:none / 零尺寸 / 满屏），壳里 absolute 的球也算
     * - 覆盖 <html> 下挂载的宿主（两三事 #tmt-fab-host 不在 body 里）
     * - 扫描 #sheld 的额外子元素
     */
    function floatingCandidates() {
        const found = [];
        const seenKeys = new Set();
        const push = info => {
            if (!info || seenKeys.has(info.key)) return;
            seenKeys.add(info.key);
            found.push(info);
        };

        const scan = (container, depth, shadowHost, insideShell) => {
            if (!container?.children || depth > 5) return;
            for (const child of Array.from(container.children)) {
                if (!child?.tagName) continue;
                const tag = child.tagName.toUpperCase();
                if (IGNORED_TAGS.has(tag) || tag === 'HEAD' || tag === 'BODY') continue;
                if (blockedFloating(child)) continue;

                const info = inspectFloating(child, { allowAbsolute: insideShell, shadowHost });
                if (info) {
                    push(info);
                    continue;   // 命中的球，内部不再拆成候选
                }

                const style = styleOf(child);
                const pos = effectivePosition(child, style);
                const { w, h } = boxSize(child);
                const pe = String(child.style?.pointerEvents || style?.pointerEvents || '').trim().toLowerCase();
                const shell = pos === 'fixed' && (pe === 'none' || (w === 0 && h === 0) || coversViewport(child));
                const next = insideShell || shell;

                if (child.shadowRoot?.children) scan(child.shadowRoot, depth + 1, shadowHost || child, next);
                if (child.children?.length) scan(child, depth + 1, shadowHost, next);
            }
        };

        scan(document.body, 0, null, false);
        if (document.documentElement?.children) scan(document.documentElement, 0, null, false);
        const sheld = document.getElementById('sheld');
        if (sheld) scan(sheld, 0, null, false);

        return found;
    }

    /* ───────────────────────── 输入区 / 页面小控件 ───────────────────────── */

    // 这些是酒馆的核心控件，收进去会把发送、菜单这类基本操作弄没，一律不碰
    const CORE_CONTROL_IDS = new Set([
        'send_but', 'mes_stop', 'send_textarea', 'options_button', 'extensionsMenu',
        'extensionsMenuButton', 'leftSendForm', 'rightSendForm', 'send_form', 'form_sheld',
        'sheld', 'chat', 'top-bar', 'top-settings-holder', 'left-nav-panel', 'right-nav-panel',
        'stscript_continue', 'stscript_impersonate',
        TRIGGER_ID, POP_ID, HINT_ID, TOAST_ID,
    ]);

    function noDescend(node) {
        if (!node?.tagName) return true;
        if (IGNORED_TAGS.has(node.tagName.toUpperCase())) return true;
        if (node.classList?.contains('mes')) return true;
        return ['chat', 'extensionsMenu', 'top-bar', 'top-settings-holder', 'left-nav-panel',
            'right-nav-panel', 'movingDivs'].includes(node.id);
    }

    function isCoreControl(node) {
        const id = String(node.id || '');
        if (CORE_CONTROL_IDS.has(id) || id.startsWith('tt-dock')) return true;
        // 三横、魔棒、发送键内部的一切都不算可收
        if (node.closest?.(`#send_but, #mes_stop, #options_button, #extensionsMenu, #stscript_continue`)) return true;
        return false;
    }

    /** 扩展自己的 UI 和酒馆核心控件：任何隐藏路径都不许碰，碰了就等于把自己或底栏弄没。 */
    function isProtectedChrome(node) {
        if (!node || node.nodeType !== 1) return true;
        const id = String(node.id || '');
        if (id.startsWith('tt-dock')) return true;
        if (node.closest?.(`#${TRIGGER_ID}, #${POP_ID}, #${TOAST_ID}, #${HINT_ID}`)) return true;
        return isCoreControl(node);
    }

    /** 看起来像能点的：button/a/role=button，或有 onclick / tabindex / inline cursor:pointer。 */
    function looksClickable(node) {
        if (!node?.tagName) return false;
        return isControl(node)
            || typeof node.onclick === 'function'
            || node.getAttribute?.('tabindex') !== null
            || String(node.style?.cursor || '').toLowerCase() === 'pointer';
    }

    /** 像"一个可点的按钮"：且尺寸不大。 */
    function isSmallControl(node) {
        if (!node?.tagName) return false;
        const tag = node.tagName.toUpperCase();
        if (IGNORED_TAGS.has(tag) || tag === 'BODY' || tag === 'HTML' || tag === 'HEAD') return false;
        if (!looksClickable(node)) return false;
        const { w, h } = boxSize(node);
        if (w < 16 || h < 16) return false;
        const vw = window.innerWidth || 400;
        return w <= Math.min(420, Math.round(vw * 0.85)) && h <= 320;
    }

    /** 收集子树里"算得上按钮"的元素，用来判断这是不是一个按钮容器（容器不能整块收）。 */
    function clickableDescendants(node) {
        const list = [];
        walkDeep(node, sub => {
            if (isHiddenNow(sub)) return false;
            if (isCoreControl(sub)) return false;
            if (looksClickable(sub)) {
                const { w, h } = boxSize(sub);
                if (w >= 16 && h >= 16) list.push(sub);
            }
            return true;
        }, { includeShadow: true, maxDepth: 3 });
        return list;
    }

    /**
     * 里面挂着两个以上按钮的，是容器（比如「TRANS-AM 控制台 / 创意工坊」外面那层 stack）。
     * 整块藏掉会把里面的面板入口一起藏了，所以永远只收最里面那个按钮。
     */
    function isContainerLike(node) {
        return clickableDescendants(node).length >= 2;
    }

    /** 输入区（#sheld 内、#chat 之外）挂着的胶囊 / 按钮，比如「创意工坊」这种贴在输入框上的。 */
    function inlineCandidates() {
        const out = [];
        const seenNodes = new Set();

        const consider = (node) => {
            if (!node?.tagName || seenNodes.has(node)) return;
            if (noDescend(node) || isCoreControl(node) || blockedFloating(node)) return;
            if (node.dataset?.ttDockHidden === '1') return;
            if (isHiddenNow(node)) return;
            if (!isSmallControl(node)) return;
            if (isContainerLike(node)) return;
            seenNodes.add(node);
            out.push({
                node,
                key: floatingKey(node, null),
                label: floatingLabel(node),
                icon: floatingIcon(node),
                shadowHost: null,
            });
        };

        const walk = (root, depth) => {
            if (!root?.children || depth > 4) return;
            for (const child of Array.from(root.children)) {
                if (!child?.tagName) continue;
                if (noDescend(child)) continue;
                consider(child);
                walk(child, depth + 1);
            }
        };

        const sheld = document.getElementById('sheld');
        if (sheld) walk(sheld, 0);
        return out;
    }

    /** 悬浮件 + 输入区按钮，按节点去重。 */
    function allCandidates() {
        const out = [];
        const seenNodes = new Set();
        for (const cand of [...floatingCandidates(), ...inlineCandidates()]) {
            if (seenNodes.has(cand.node)) continue;
            seenNodes.add(cand.node);
            out.push(cand);
        }
        return out;
    }

    /* ───────────────────────── 收纳与恢复 ───────────────────────── */

    /** 记住被我们内联藏过的节点（用 Map 而不是 WeakMap，才能主动把"没人管"的节点放出来）。 */
    const inlineHidden = new Map();

    // 只设 display 是不够的：有些插件每一帧都把 display 改回去，球就又出来了。
    // 四条一起上，只要有一条没被插件重写，它就看不见。
    const HIDE_PROPS = {
        display: 'none',
        visibility: 'hidden',
        opacity: '0',
        'pointer-events': 'none',
    };

    function inlineHide(node, registry = inlineHidden, flag = 'ttDockHidden') {
        if (!node?.style) return;
        if (!registry.has(node)) {
            const saved = {};
            for (const prop of Object.keys(HIDE_PROPS)) {
                saved[prop] = [node.style.getPropertyValue(prop), node.style.getPropertyPriority(prop)];
            }
            registry.set(node, saved);
        }
        node.dataset[flag] = '1';
        for (const [prop, value] of Object.entries(HIDE_PROPS)) node.style.setProperty(prop, value, 'important');
        ensureNodeGuard(node, registry);
    }

    /**
     * 单独盯住这个节点的 style：插件每帧把 display 改回去时，下一瞬间再压回来。
     * 只观察我们自己藏过的少数节点，不会给整页 DOM 增加负担。
     */
    const nodeGuards = new Map();

    function ensureNodeGuard(node, registry = inlineHidden) {
        if (nodeGuards.has(node)) return;
        const observer = new MutationObserver(() => {
            if (!registry.has(node)) return;
            for (const [prop, value] of Object.entries(HIDE_PROPS)) {
                const keep = node.style.getPropertyValue(prop) === value
                    && node.style.getPropertyPriority(prop) === 'important';
                if (!keep) node.style.setProperty(prop, value, 'important');
            }
        });
        observer.observe(node, { attributes: true, attributeFilter: ['style'] });
        nodeGuards.set(node, observer);
    }

    function inlineShow(node, registry = inlineHidden, flag = 'ttDockHidden') {
        if (!node?.style) return;
        const saved = registry.get(node);
        if (saved) {
            for (const prop of Object.keys(HIDE_PROPS)) {
                const value = saved[prop] || ['', ''];
                node.style.removeProperty(prop);
                if (value[0]) node.style.setProperty(prop, value[0], value[1] || '');
            }
            registry.delete(node);
        } else {
            for (const prop of Object.keys(HIDE_PROPS)) node.style.removeProperty(prop);
        }
        nodeGuards.get(node)?.disconnect();
        nodeGuards.delete(node);
        delete node.dataset[flag];
    }

    /** 真的看不见了吗（隐藏属性被插件改回来时返回 false）。 */
    function isVisuallyHidden(node) {
        if (!node?.isConnected) return true;
        const style = styleOf(node);
        const { w, h } = boxSize(node);
        if (!w || !h) return true;
        if (!style) return false;
        if (style.display === 'none') return true;
        if (style.visibility === 'hidden') return true;
        const rawOpacity = String(style.opacity ?? '').trim();
        const opacity = rawOpacity === '' ? 1 : Number(rawOpacity);   // 空值不能当 0，否则所有元素都被判成"看不见"
        if (Number.isFinite(opacity) && opacity <= 0.05) return true;
        return false;
    }

    /**
     * 收尾：藏过但现在已经没有任何收纳记录负责的节点，一律放出来。
     * 这是"记录被自动作废、节点却一直藏着"的解药——控制台这类东西不会再永久消失。
     */
    function releaseOrphans(covered) {
        for (const node of [...inlineHidden.keys()]) {
            if (!covered.has(node) || !node.isConnected) inlineShow(node);
        }
        let marked = [];
        try {
            marked = [...document.querySelectorAll('[data-tt-dock-hidden="1"]')];
        } catch {
            marked = [];
        }
        for (const node of marked) {
            if (!covered.has(node)) inlineShow(node);
        }
    }

    /* ───────────────────────── 主页净化 ───────────────────────── */
    // 只藏"静态装饰"：版本号串、欢迎页这类。按钮、面板入口、发送区一律不碰。

    const cleanHidden = new Map();

    /** 内置识别规则：按文字认，认不到就什么都不做，不会瞎藏。 */
    const SMART_CLEANS = {
        version: {
            label: '顶部版本号',
            re: /^TauriTavern\b[\s\S]{0,80}$/iu,
            max: 120,
            note: '设置面板标题下那行版本串',
        },
        welcome: {
            label: 'Assistant 欢迎页',
            re: /试着问我一些问题吧|欢迎页面助手/u,
            max: 400,
            note: '第 0 层的默认欢迎语',
        },
    };

    function depthOf(node) {
        let depth = 0;
        let cur = node;
        while (cur && cur !== document.body && depth < 40) {
            cur = cur.parentElement;
            depth += 1;
        }
        return depth;
    }

    function textOf(node) {
        return String(node?.textContent || '').replace(/\s+/gu, ' ').trim();
    }

    /** 从一段文字往上收一层：收成"这一行 / 这一块"，但不许收进按钮和整屏容器。 */
    function expandForClean(node, maxLen) {
        let cur = node;
        const vh = window.innerHeight || 800;
        for (let i = 0; i < 2; i += 1) {
            const parent = cur.parentElement;
            if (!parent || parent === document.body || parent === document.documentElement) break;
            if (isProtectedChrome(parent)) break;
            const text = textOf(parent);
            if (!text || text.length > maxLen) break;
            // 只往上收"纯包装层"：父节点除我们之外没有别的元素，收上去不会吃掉别的控件
            if (parent.childElementCount !== 1) break;
            if (parent.querySelector('button, input, textarea, select, a[href]')) break;
            const { h } = boxSize(parent);
            if (h > vh * 0.45) break;
            cur = parent;
        }
        return cur;
    }

    /** 按文字找最里层命中，再往上收到一块完整的行。 */
    function findByText(re, maxLen) {
        let best = null;
        let bestDepth = -1;
        for (const node of document.querySelectorAll('body *')) {
            const tag = node.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') continue;
            if (isProtectedChrome(node)) continue;
            const text = textOf(node);
            if (!text || text.length > maxLen) continue;
            if (!re.test(text)) continue;
            const depth = depthOf(node);
            if (depth >= bestDepth) {
                best = node;
                bestDepth = depth;
            }
        }
        if (!best) return null;
        // 欢迎页：优先收成整条消息（ST 的 .mes），名字与头像一起消失
        if (/欢迎页面助手|试着问我/u.test(String(best.textContent || ''))) {
            let cur = best;
            for (let i = 0; i < 10 && cur && cur !== document.body; i += 1, cur = cur.parentElement) {
                const cls = String(cur.className || '');
                if (/\bmes\b|mes_block|message/i.test(cls) && textOf(cur).length <= maxLen * 2) return cur;
            }
        }
        return expandForClean(best, maxLen);
    }

    function cleanTargets(item) {
        const out = [];
        if (item.smart) {
            const rule = SMART_CLEANS[item.smart];
            if (!rule) return out;
            const node = findByText(rule.re, rule.max);
            if (node) out.push(node);
            return out;
        }
        for (const node of safeQueryAll(item.selector)) {
            if (!isProtectedChrome(node)) out.push(node);
        }
        if (out.length) return out;
        const text = item.fp?.text;
        if (text && text.length >= 2) {
            try {
                const esc = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const node = findByText(new RegExp(esc, 'u'), 400);
                if (node) out.push(node);
            } catch {
                /* 文字里带正则元字符，认不出来就算了 */
            }
        }
        return out;
    }

    function applyCleans() {
        const covered = new Set();
        const rules = [];
        for (const item of state.cleans) {
            for (const node of cleanTargets(item)) {
                if (isProtectedChrome(node) || node === document.body) continue;
                inlineHide(node, cleanHidden, 'ttDockClean');
                covered.add(node);
                if (!item.smart && item.selector) rules.push(item.selector);
            }
        }

        // 样式表兜底：选择器稳定的记录，节点被重建也能直接命中
        let style = document.getElementById(CLEAN_STYLE_ID);
        if (rules.length) {
            if (!style) {
                style = el('style', '', '');
                style.id = CLEAN_STYLE_ID;
                document.head.append(style);
            }
            style.textContent = rules.map(selector => `${selector}{display:none !important;}`).join('\n');
        } else {
            style?.remove();
        }

        for (const node of [...cleanHidden.keys()]) {
            if (!covered.has(node) || !node.isConnected) inlineShow(node, cleanHidden, 'ttDockClean');
        }
    }

    function addClean(item) {
        if (!item) return false;
        if (state.cleans.some(exist => exist.key === item.key)) {
            toast('已经藏过了');
            return false;
        }
        state.cleans.push(item);
        applyCleans();
        saveState(true);
        renderPopIfOpen();
        toast(`已隐藏「${item.label || '元素'}」`);
        return true;
    }

    function removeClean(key) {
        state.cleans = state.cleans.filter(item => item.key !== key);
        applyCleans();
        saveState(true);
        renderPopIfOpen();
        toast('已恢复显示');
    }

    function releaseCleans() {
        for (const node of [...cleanHidden.keys()]) inlineShow(node, cleanHidden, 'ttDockClean');
        state.cleans = [];
        applyCleans();
        saveState(true);
        renderPopIfOpen();
        toast('主页装饰已全部恢复');
    }

    /** 自动清理：只加"现在认得到"的那几条，认不到的明说，不等下次。 */
    function autoClean() {
        const added = [];
        const missing = [];
        for (const [id, rule] of Object.entries(SMART_CLEANS)) {
            const key = `smart:${id}`;
            if (state.cleans.some(item => item.key === key)) continue;
            if (!findByText(rule.re, rule.max)) {
                missing.push(rule.label);
                continue;
            }
            state.cleans.push({ key, label: rule.label, smart: id, selector: '', fp: null });
            added.push(rule.label);
        }
        if (added.length) {
            applyCleans();
            saveState(true);
            renderPopIfOpen();
        }
        if (added.length) toast(`已隐藏：${added.join('、')}`);
        else if (missing.length) toast(`当前页面没找到：${missing.join('、')}`);
        else toast('该藏的已经藏好了');
    }

    const droppedPicks = new Set();

    /** 老版本可能把"一层装着多个按钮的外壳"也收进来了（会把整个面板入口一起藏掉），这里自动清掉。 */
    function repairPicks() {
        const bad = [];
        for (const pick of state.picks) {
            if (droppedPicks.has(pick.key)) continue;
            const targets = hideTargetsOf(pick);
            const hitsChrome = targets.some(node => isProtectedChrome(node));
            const node = targets[0];
            if (hitsChrome || (node && isContainerLike(node))) {
                bad.push(pick);
                droppedPicks.add(pick.key);
            }
        }
        if (!bad.length) return false;
        state.picks = state.picks.filter(pick => !droppedPicks.has(pick.key));
        saveState(true);
        toast(`已停用 ${bad.length} 条会连带隐藏面板或底栏的收纳记录`);
        return true;
    }

    /** 选择器写死到扩展自己身上的记录直接作废——这是唯一能让自己"消失"的路径。 */
    function selectorHitsChrome(selector) {
        if (!selector) return false;
        try {
            return [...document.querySelectorAll(selector)].some(node => isProtectedChrome(node));
        } catch {
            return true;
        }
    }

    /** 正在"临时放出来给人点"的记录：这期间看门狗和刷新都不许把它再藏回去。 */
    const revealHold = new Set();

    function applyPicks() {
        repairPicks();
        for (const pick of state.picks) {
            if (pick.mode === 'shadow' || !pick.selector) continue;
            if (selectorHitsChrome(pick.selector) && !droppedPicks.has(pick.key)) {
                droppedPicks.add(pick.key);
                state.picks = state.picks.filter(item => item.key !== pick.key);
                saveState(true);
                toast('已停用一条指向底栏的收纳记录');
            }
        }
        // 1) CSS 规则：light DOM 的稳定选择器，插件重建节点后也能命中（同款多份一起藏）
        let style = document.getElementById(HIDE_STYLE_ID);
        const rules = state.picks
            .filter(pick => pick.mode !== 'shadow' && pick.selector && !revealHold.has(pick.key))
            .map(pick => `${pick.selector}{display:none !important;}`);
        if (rules.length) {
            if (!style) {
                style = el('style', '', '');
                style.id = HIDE_STYLE_ID;
                document.head.append(style);
            }
            style.textContent = rules.join('\n');
        } else {
            style?.remove();
        }

        // 2) 内联：Shadow 内部 document 级 CSS 打不进去；插件重建出多份时也要逐份藏
        const covered = new Set();
        for (const pick of state.picks) {
            if (revealHold.has(pick.key)) continue;
            for (const target of hideTargetsOf(pick)) {
                if (isProtectedChrome(target)) continue;
                inlineHide(target);
                covered.add(target);
            }
            // 3a) 记录的按钮藏不住时，连带藏掉它所在的那层小悬浮容器
            for (const wrap of safeQueryAll(pick.wrap)) {
                if (isProtectedChrome(wrap)) continue;
                inlineHide(wrap);
                covered.add(wrap);
            }
        }
        // 3b) 记录的选择器在 light DOM 一个都不剩、但某个 shadowRoot 里有一颗：升级成 shadow 模式
        for (const pick of state.picks) {
            if (pick.mode === 'shadow' || !pick.selector) continue;
            if (safeQueryAll(pick.selector).length) continue;
            const loose = shadowFindings({ ...pick, innerSelector: pick.selector });
            if (!loose.length) continue;
            const host = loose[0].host;
            if (!host) continue;
            pick.mode = 'shadow';
            pick.hostSelector = cssPath(host);
            pick.innerSelector = pick.selector;
            pick.hideInner = false;
            pick.selector = '';
            const style = document.getElementById(HIDE_STYLE_ID);
            if (style) style.textContent = state.picks.filter(item => item.mode !== 'shadow' && item.selector).map(item => `${item.selector}{display:none !important;}`).join('\n');
            inlineHide(host);
            covered.add(host);
            saveState(true);
        }
        for (const pick of state.picks) watchPickSubtree(pick);

        // 3) 收尾：没人负责的隐藏一律撤销，别让某个控件被"藏了但记录没了"卡死
        releaseOrphans(covered);
    }

    function addPick(pick) {
        if (!pick) return;
        if (state.picks.some(item => item.key === pick.key)) {
            toast('已经收纳过了');
            return;
        }
        const node = resolvePick(pick);
        if (node && isContainerLike(node)) {
            toast('这是个容器，收进来会把里面的按钮一起藏掉');
            return;
        }
        if (node) pick.wrap = floatingHostOf(node);
        state.picks.push(pick);
        applyPicks();
        saveState(true);
        toast(`已收纳「${pick.label}」`);
        setTimeout(() => confirmHidden(pick), 900);
    }

    /**
     * 收纳完验证一次：真看不见就结束；还被插件改回显示，就把最近的那层小悬浮容器一起藏掉，
     * 藏不住则明说，不装作成功。
     */
    /**
     * 球外面那层悬浮宿主：st-mate 收纳野生悬浮物时藏的是宿主，不是里面那颗小按钮。
     * 只藏按钮的话，宿主自己画的圆环 / 背板还留着，看起来就像"没收起"。
     */
    function floatingHostOf(node) {
        let cur = node?.parentElement;
        for (let i = 0; cur && i < 3; i += 1, cur = cur.parentElement) {
            if (!cur || cur === document.body || cur === document.documentElement) return '';
            if (isProtectedChrome(cur) || noDescend(cur)) return '';
            const pos = effectivePosition(cur, styleOf(cur));
            if (pos !== 'fixed' && pos !== 'absolute') continue;
            const { w, h } = boxSize(cur);
            if (w > 520 || h > 520) return '';
            if (isContainerLike(cur) && clickableDescendants(cur).length > 1) return '';
            return cssPath(cur);
        }
        return '';
    }

    /** 长按格子：把自己这条记录到底指着什么、现在算不算藏住，直接报出来。 */
    function diagnosePick(key) {
        const pick = state.picks.find(item => item.key === key);
        if (!pick) return;
        const targets = hideTargetsOf(pick);
        const detail = targets.slice(0, 2).map(node => {
            const style = styleOf(node);
            return `${node.tagName.toLowerCase()}#${node.id || '-'}[${style?.display || '?'}/${style?.visibility || '?'}/${style?.opacity || '?'}]`;
        }).join(' ');
        const state2 = targets.length
            ? (targets.some(node => !isVisuallyHidden(node)) ? '仍可见' : '已隐藏')
            : '没找到节点';
        const wrapNodes = safeQueryAll(pick.wrap);
        const wrapState = wrapNodes.map(node => {
            const style = styleOf(node);
            return `${style?.display || '?'}/${style?.visibility || '?'}/${style?.opacity || '?'}`;
        }).join(',');
        toast(`「${pick.label}」${state2}｜命中 ${targets.length}｜${pick.selector}${pick.wrap ? `｜宿主 ${pick.wrap} [${wrapState || '无'}]` : '｜无宿主'}｜${detail}`);
    }

    function confirmHidden(pick) {
        if (!state.picks.includes(pick) || revealHold.has(pick.key)) return;
        const targets = hideTargetsOf(pick);
        const visible = targets.filter(node => !isVisuallyHidden(node) && !safeQueryAll(pick.wrap).includes(node));

        // 记录瞄的不是屏幕上那颗球（同名控件还另有其人）：改瞄真正看得见的那个
        if (!visible.length) {
            const stray = allCandidates().find(cand => coup(cand, pick, targets));
            if (stray) {
                pick.selector = cssPath(stray.node);
                pick.fp = fingerprint(stray.node);
                pick.key = stray.key;
                pick.wrap = floatingHostOf(stray.node) || pick.wrap;
                applyPicks();
                saveState(true);
                toast(`已对准「${pick.label}」真正的那个球`);
            }
            return;
        }

        for (const node of visible) {
            let cur = node.parentElement;
            for (let i = 0; cur && i < 3; i += 1, cur = cur.parentElement) {
                if (isProtectedChrome(cur) || cur === document.body) break;
                const pos = effectivePosition(cur, styleOf(cur));
                if (pos !== 'fixed' && pos !== 'absolute') continue;
                const { w, h } = boxSize(cur);
                if (w > 520 || h > 520) continue;
                pick.wrap = cssPath(cur);
                applyPicks();
                saveState(true);
                return;
            }
        }
        toast(`「${pick.label}」会把自己改回可见，可能藏不干净`);
    }

    /** 每条记录自己的子树观察器：球被插件原地重建时立刻补隐藏，不用等看门狗。 */
    const pickWatches = new Map();

    function watchPickSubtree(pick) {
        const node = resolvePick(pick);
        const target = safeQuery(pick.wrap) || node?.parentElement || null;
        if (!target) return;
        const cur = pickWatches.get(pick.key);
        if (cur && cur.target === target && cur.target.isConnected) return;
        cur?.observer.disconnect();
        const observer = new MutationObserver(records => {
            if (!state.picks.includes(pick)) {
                observer.disconnect();
                pickWatches.delete(pick.key);
                return;
            }
            if (revealHold.has(pick.key)) return;   // 正在给人点，别补刀
            // 插件把球拆了重建时，新节点外形可能已经不符合"悬浮件"的特征，
            // 靠几何扫描是找不回来的；这里直接按名字认人，认到就当场藏。
            for (const record of records) {
                for (const added of record.addedNodes || []) {
                    const node = added.nodeType === 1 ? added : null;
                    if (node) absorbRebuild(pick, node);
                }
            }
            hidePickNow(pick);
        });
        observer.observe(target, { childList: true, subtree: true });
        pickWatches.set(pick.key, { observer, target });
    }

    function labelMatches(pick, node) {
        const name = String(pick.label || '').replace(/\s+/g, '');
        if (name) {
            const text = String(node.textContent || '').replace(/\s+/g, '');
            if (text.includes(name)) return true;
            const aria = String(node.getAttribute?.('aria-label') || node.getAttribute?.('title') || '').replace(/\s+/g, '');
            if (aria && aria.includes(name)) return true;
        }
        const fp = pick.fp || {};
        if (node.id && fp.tag && node.tagName.toLowerCase() === String(fp.tag).toLowerCase()) return true;
        return false;
    }

    /** 重建出来的那份：先藏它自己，再把它所在的小悬浮层一起藏掉（层会一直活着）。 */
    function absorbRebuild(pick, node) {
        const self = labelMatches(pick, node) ? node : Array.from(node.querySelectorAll?.('*') || []).slice(0, 60).find(child => labelMatches(pick, child));
        if (!self) return false;
        if (!isProtectedChrome(self)) inlineHide(self);
        const wrap = floatingHostOf(self) || (() => {
            const parent = self.parentElement;
            if (!parent || parent === document.body) return '';
            const pos = effectivePosition(parent, styleOf(parent));
            if (pos !== 'fixed' && pos !== 'absolute') return '';
            const { w, h } = boxSize(parent);
            if (w > 520 || h > 520) return '';
            return cssPath(parent);
        })();
        if (wrap) {
            pick.wrap = wrap;
            for (const host of safeQueryAll(wrap)) if (!isProtectedChrome(host)) inlineHide(host);
        }
        return true;
    }

    const strayTimers = new Map();

    function hideTargetsQuick(pick) {
        for (const target of hideTargetsOf(pick)) {
            if (!isProtectedChrome(target)) inlineHide(target);
        }
        for (const wrap of safeQueryAll(pick.wrap)) {
            if (!isProtectedChrome(wrap)) inlineHide(wrap);
        }
    }

    function hidePickNow(pick) {
        if (revealHold.has(pick.key)) return;
        hideTargetsQuick(pick);
        if (strayTimers.has(pick.key)) return;
        // 重活（全页扫同名候选）先压 150ms，避免插件动画期间反复扫
        strayTimers.set(pick.key, setTimeout(() => {
            strayTimers.delete(pick.key);
            rescueStray(pick);
        }, 150));
    }

    function rescueStray(pick) {
        if (!state.picks.includes(pick)) return;
        const targets = hideTargetsOf(pick);
        const stillVisible = targets.some(node => !isVisuallyHidden(node));
        if (targets.length && !stillVisible) return;   // 已经藏住了，不必再找
        const stray = allCandidates().find(cand => coup(cand, pick, targets));
        if (!stray) return;
        pick.selector = cssPath(stray.node);
        pick.fp = fingerprint(stray.node);
        pick.wrap = floatingHostOf(stray.node) || pick.wrap;
        hideTargetsQuick(pick);
        watchPickSubtree(pick);
        saveState(true);
    }

    /** 同名、可见、又不在我们已处理范围内的候选。 */
    function coup(cand, pick, targets) {
        if (!cand?.node || cand.label !== pick.label) return false;
        if (targets.includes(cand.node)) return false;
        if (isProtectedChrome(cand.node)) return false;
        if (!isPageVisible(cand.node) || isVisuallyHidden(cand.node)) return false;
        return true;
    }

    function releaseAllPicks() {
        revealHold.clear();
        for (const pick of state.picks) {
            for (const target of hideTargetsOf(pick)) inlineShow(target);
        }
        state.picks = [];
        applyPicks();
        saveState();
        renderPop();
        positionPop();
        toast('全部悬浮件已恢复显示');
    }

    function removePick(key) {
        revealHold.delete(key);
        const pick = state.picks.find(item => item.key === key);
        if (pick) {
            for (const target of hideTargetsOf(pick)) inlineShow(target);
        }
        state.picks = state.picks.filter(item => item.key !== key);
        applyPicks();
        saveState();
        renderPop();
        positionPop();
        toast('已移出收纳，恢复显示');
    }

    function togglePickMode(force, mode = 'pick') {
        const next = typeof force === 'boolean' ? force : !picking;
        if (next === picking) return;
        picking = next;
        pickMode = mode;
        document.documentElement.classList.toggle('tt-dock-picking', picking);

        if (picking) {
            closePop();
            pickHintEl = el('div', '', '');
            pickHintEl.id = HINT_ID;
            const text = el('span', '', pickMode === 'clean' ? '点一下要隐藏的东西' : '点一下要收纳的悬浮按钮');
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

    /**
     * 点选：先沿 composedPath 往上找悬浮件（这样 Shadow DOM 里的球也能摸到宿主），
     * 点到空白再按坐标找命中的固定层。
     */
    function onPickClick(event) {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`#${TRIGGER_ID}, #${POP_ID}, #${HINT_ID}`)) return;

        event.preventDefault();
        event.stopPropagation();

        if (pickMode === 'clean') {
            const raw = event.composedPath?.()[0] || target;
            const base = raw instanceof HTMLElement ? raw : null;
            if (base) {
                const node = expandForClean(base, 400);
                const label = (textOf(node) || node.tagName.toLowerCase()).slice(0, 10);
                addClean({
                    key: `clean:${cssPath(node)}`,
                    label,
                    smart: '',
                    selector: cssPath(node),
                    fp: { tag: node.tagName.toLowerCase(), text: textOf(node).slice(0, 16) },
                });
            }
            togglePickMode(false);
            return;
        }

        const cand = candidateFromEvent(event);
        if (cand) {
            const pick = pickFromCandidate(cand);
            if (pick) {
                addPick(pick);
                if (popOpen) {
                    renderPop();
                    positionPop();
                }
            }
        } else {
            toast('这里没有可收纳的控件（发送、菜单这类核心按钮不收）');
        }
        togglePickMode(false);
    }

    function candidateFromEvent(event) {
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
        const inline = [];

        for (const node of path) {
            if (!(node instanceof HTMLElement)) continue;
            if (IGNORED_TAGS.has(node.tagName.toUpperCase())) continue;
            if (blockedFloating(node) || isCoreControl(node)) continue;
            if (node.closest?.('#chat')) continue;   // 聊天区里的按钮不动

            const info = inspectFloating(node, { allowAbsolute: true });
            if (info) return info;
            if (node.shadowRoot?.children) {
                const host = node;
                const found = [];
                const scanShadow = (parent) => {
                    for (const child of Array.from(parent.children ?? [])) {
                        const hit = inspectFloating(child, { allowAbsolute: true, shadowHost: host });
                        if (hit) {
                            found.push(hit);
                            continue;
                        }
                        if (child.children?.length) scanShadow(child);
                    }
                };
                scanShadow(node.shadowRoot);
                if (found.length) return found[0];
            }
            // 输入区 / 页面上的小胶囊也认；composedPath 是从点击点往上走的，
            // 所以 inline[0] 才是离手指最近的那个按钮，取最后一个会取到外层容器
            if (isSmallControl(node) && !isContainerLike(node)) inline.push(node);
        }

        if (inline.length) {
            const node = inline[0];
            return {
                node,
                key: floatingKey(node, null),
                label: floatingLabel(node),
                icon: floatingIcon(node),
                shadowHost: null,
            };
        }
        return fixedAtPoint(event.clientX, event.clientY);
    }

    function fixedAtPoint(x, y) {
        let best = null;
        let bestArea = Infinity;
        for (const cand of floatingCandidates()) {
            const rect = cand.node.getBoundingClientRect?.();
            if (!rect || !rect.width || !rect.height) continue;
            const hit = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
            if (!hit) continue;
            const area = rect.width * rect.height;
            if (area < bestArea) {
                bestArea = area;
                best = cand;
            }
        }
        return best;
    }

    /* ───────────────────────── 拖入吞噬 ───────────────────────── */

    const DRAG_ARM_MS = 260;      // 按住多久算"要拖"而不是"要滚"
    const DRAG_SLOP_PX = 10;      // 按住前后允许的抖动
    const DROP_PAD_PX = 22;       // 收纳图标周围放宽的落点

    let dragState = null;

    function startDragWatch() {
        document.addEventListener('pointerdown', onDragDown, { capture: true, passive: true });
        document.addEventListener('pointermove', onDragMove, { capture: true, passive: false });
        document.addEventListener('pointerup', onDragUp, { capture: true, passive: true });
        document.addEventListener('pointercancel', endDrag, { capture: true, passive: true });
    }

    function onDragDown(event) {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`#${TRIGGER_ID}, #${POP_ID}, #${HINT_ID}, #${TOAST_ID}`)) return;
        if (popOpen || picking) return;

        const cand = candidateFromEvent(event);
        if (!cand) return;

        dragState = {
            cand,
            x: event.clientX,
            y: event.clientY,
            armed: false,
            active: false,
            ghost: null,
            armTimer: setTimeout(armDrag, DRAG_ARM_MS),
        };
    }

    function armDrag() {
        if (!dragState) return;
        dragState.armed = true;
        const trigger = document.getElementById(TRIGGER_ID);
        trigger?.classList.add('is-droptarget');
        try {
            navigator.vibrate?.(12);
        } catch {
            /* 忽略 */
        }
    }

    function onDragMove(event) {
        const state = dragState;
        if (!state) return;

        if (!state.armed) {
            if (Math.abs(event.clientX - state.x) > DRAG_SLOP_PX || Math.abs(event.clientY - state.y) > DRAG_SLOP_PX) {
                endDrag();
            }
            return;
        }

        state.active = true;
        // 拖起来之后别再让页面跟着滚
        if (event.cancelable) event.preventDefault();
        moveGhost(state, event.clientX, event.clientY);
    }

    function onDragUp(event) {
        const state = dragState;
        if (!state) return;

        if (state.active && hitsTrigger(event.clientX, event.clientY)) {
            const pick = pickFromCandidate(state.cand);
            endDrag();
            if (pick) {
                swallowNextClick();
                addPick(pick);
                renderPopIfOpen();
            }
            return;
        }
        endDrag();
    }

    function endDrag() {
        if (!dragState) return;
        clearTimeout(dragState.armTimer);
        dragState.ghost?.remove();
        document.getElementById(TRIGGER_ID)?.classList.remove('is-droptarget');
        dragState = null;
    }

    function moveGhost(state, x, y) {
        if (!state.ghost) {
            const ghost = el('div', 'tt-dock-ghost');
            ghost.append(el('i', 'fa-solid fa-fw fa-box-archive'));
            ghost.append(el('span', '', state.cand.label));
            document.body.append(ghost);
            state.ghost = ghost;
        }
        state.ghost.style.left = `${x}px`;
        state.ghost.style.top = `${y}px`;
    }

    function hitsTrigger(x, y) {
        const trigger = document.getElementById(TRIGGER_ID);
        if (!trigger) return false;
        const rect = trigger.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        return x >= rect.left - DROP_PAD_PX && x <= rect.right + DROP_PAD_PX
            && y >= rect.top - DROP_PAD_PX && y <= rect.bottom + DROP_PAD_PX;
    }

    /**
     * 拖完松手那次 click 可能落到原来的球或它的容器上（顺带打开一个面板），拦掉那一下。
     * 但用户紧接着点收纳图标是正常操作，不能一起吞掉。
     */
    function swallowNextClick() {
        const block = event => {
            const target = event.target;
            if (target instanceof HTMLElement && target.closest(`#${TRIGGER_ID}, #${POP_ID}`)) return;
            event.preventDefault();
            event.stopPropagation();
            document.removeEventListener('click', block, true);
        };
        document.addEventListener('click', block, { capture: true });
        setTimeout(() => document.removeEventListener('click', block, true), 500);
    }

    function renderPopIfOpen() {
        if (!popOpen) return;
        renderPop();
        positionPop();
    }

    /* ───────────────────────── 刷新 ───────────────────────── */

    function refresh() {
        // 图标先保证在，其它步骤任何一步出错都不能把入口弄没
        try {
            ensureTrigger();
            ensureHostObserver();
        } catch {
            /* 忽略 */
        }
        try {
            applyCleans();
        } catch {
            /* 净化失败不拖累其它步骤 */
        }
        if (!document.getElementById('form_sheld')) return;
        try {
            entries = collectEntries();
            applyWandVisibility();
        } catch {
            /* 忽略 */
        }
        try {
            applyPicks();
        } catch {
            /* 忽略 */
        }
        if (popOpen) {
            renderPop();
            positionPop();
        }
    }

    /**
     * 节流而不是防抖：面板开着、插件在动画里连续改 DOM 时会一直有 mutation，
     * 防抖会被无限推迟（隐藏永远套不上）。这里保证已有一次待执行就不再重置。
     */
    function scheduleRefresh() {
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = 0;
            refresh();
        }, 120);
    }

    /**
     * 页面/对话切换时，宿主容器里的挂件会被整个重建（新节点、新 id）。
     * 只盯魔棒菜单不够，得盯 body / sheld / 输入区这些"挂件会长出来"的地方，
     * 重建后 120ms 内重新套用隐藏规则，否则会看到"又冒出来一个新的"。
     */
    const observedHosts = new WeakSet();
    let hostObserver = null;

    function ensureHostObserver() {
        if (!hostObserver) hostObserver = new MutationObserver(scheduleRefresh);
        const hosts = [
            document.body,
            document.getElementById('sheld'),
            document.getElementById('form_sheld'),
            document.getElementById('movingDivs'),
            document.getElementById('rightSendForm'),
        ];
        for (const node of hosts) {
            if (!node || observedHosts.has(node)) continue;
            observedHosts.add(node);
            try {
                hostObserver.observe(node, { childList: true });
            } catch {
                /* 忽略无法观察的节点 */
            }
        }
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

        try {
            await loadState();
        } catch {
            /* 状态读不出来也要有图标：先当空面板跑起来 */
        }
        ensureTrigger();
        refresh();
        watchMenu();
        watchTrigger();
        applyCleans();
        applyPicks();
        startDragWatch();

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
