/**
 * 底栏收纳助手 — happy-dom 冒烟测试
 *
 *   npm install          # 只装 happy-dom
 *   npm test             # 跑全部断言
 *
 * happy-dom 不做布局：getBoundingClientRect 一律返回 0、getComputedStyle 的
 * display 不可靠，所以被测节点需要手动 stub rect；进程因为存在窗口定时器不会
 * 自己退出，跑完打印 DONE3 后需要手动结束（CI 里用 timeout 或 process.exit）。
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Window } from 'happy-dom';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.resolve(here, '..', process.argv[2] || 'index.js');
const window = new Window({ url: 'http://localhost/' });
const { document } = window;

document.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form">
      <div id="leftSendForm"><div id="options_button"></div></div>
      <textarea id="send_textarea"></textarea>
      <div id="rightSendForm"><div id="stscript_continue"></div><div id="send_but"></div></div>
    </div>
    <div id="transam-stack" style="position:absolute;left:120px;bottom:64px;display:flex;flex-direction:column;gap:6px;">
      <div id="transam-console" style="width:200px;height:40px;cursor:pointer;"><span>TRANS-AM 控制台</span></div>
      <div id="transam-workshop" style="width:150px;height:40px;cursor:pointer;"><span>创意工坊</span></div>
    </div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;">
  <div id="data_bank_wand_container" class="extension_container">
    <div class="list-group-item" role="button"><span>打开数据库</span></div>
  </div>
  <div class="list-group-item" id="tt_sync_item" role="button"><span>同步面板</span></div>
  <div class="list-group-item" role="button"><span>楼层管理器</span></div>
</div>
<div id="float-avatar" style="position:fixed;width:48px;height:48px;right:16px;bottom:80px;">头像</div>
<div id="float-shell" style="position:fixed;width:390px;height:800px;pointer-events:none;">
  <div class="shell-orb" style="position:absolute;width:40px;height:40px;pointer-events:auto;">O</div>
</div>
`;

const taps = { db: 0, sync: 0, floor: 0, qqj: 0, tmt: 0, orb: 0, workshop: 0, console: 0 };
document.querySelector('#data_bank_wand_container .list-group-item').addEventListener('click', () => { taps.db += 1; });
document.getElementById('tt_sync_item').addEventListener('click', () => { taps.sync += 1; });
document.querySelectorAll('#extensionsMenu > .list-group-item')[1].addEventListener('click', () => { taps.floor += 1; });
document.querySelector('.shell-orb').addEventListener('pointerdown', () => { taps.orb += 1; });
document.getElementById('transam-workshop').addEventListener('click', () => { taps.workshop += 1; });
document.getElementById('transam-console').addEventListener('click', () => { taps.console += 1; });

const qqj = document.createElement('div');
qqj.id = 'qqj-fab-host';
qqj.setAttribute('style', 'position:fixed;width:56px;height:56px;right:100px;bottom:120px;z-index:9999;');
document.body.append(qqj);
const qqjRoot = qqj.attachShadow({ mode: 'open' });
qqjRoot.innerHTML = '<button class="qqj-orb" style="width:56px;height:56px;border-radius:50%;"></button>';
qqjRoot.querySelector('button').addEventListener('pointerdown', () => { taps.qqj += 1; });

const tmt = document.createElement('div');
tmt.id = 'tmt-fab-host';
tmt.setAttribute('style', 'position:fixed;width:48px;height:48px;left:12px;bottom:120px;');
document.documentElement.append(tmt);
const tmtRoot = tmt.attachShadow({ mode: 'open' });
tmtRoot.innerHTML = '<button style="width:48px;height:48px;"></button>';
tmtRoot.querySelector('button').addEventListener('pointerdown', () => { taps.tmt += 1; });

const log = (...a) => console.log(...a);
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
const trigger = () => document.getElementById('tt-dock-trigger');
const pop = () => document.getElementById('tt-dock-pop');
const cells = () => [...(pop()?.querySelectorAll('.tt-dock-cell') ?? [])];
const tap = node => node.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const label = node => (node.querySelector('.tt-dock-cell-label')?.textContent || '').trim();
const cellFor = text => cells().find(c => label(c).includes(text));
const openAdd = async () => {
  tap(trigger());
  await tick(20);
  tap(pop().querySelector('[data-action="view-add"]'));
  await tick(20);
};
const openDock = async () => {
  tap(trigger());
  await tick(20);
  const back = pop().querySelector('[data-action="view-dock"]');
  if (back) tap(back);
  await tick(20);
};

window.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(120);

log('1. trigger:', Boolean(trigger()));
tap(trigger());
await tick(20);
log('2. default empty:', pop().querySelector('.tt-dock-empty')?.textContent.slice(0, 10), '| cells:', cells().length);

await openAdd();
const dbRow = document.querySelector('#data_bank_wand_container .list-group-item');
tap(cellFor('打开数据库'));
await tick(30);
log('2b. wand row hidden:', `"${dbRow.style.display}"`, '| container:', `"${document.getElementById('data_bank_wand_container').style.display}"`);
tap(pop().querySelector('[data-action="view-dock"]'));
await tick(20);
tap(cellFor('打开数据库'));
await tick(40);
log('2c. menu entry tap:', taps.db);

await openAdd();
log('3. add view:', cells().map(c => label(c)).join(' / '));

tap(cellFor('千千结'));
await tick(30);
log('4. dock shadow host -> display:', `"${qqj.style.display}"`, '| mark:', qqj.dataset.ttDockHidden, '| css:', document.getElementById('tt-dock-hide-style')?.textContent?.trim() || '(none)');

tap(cellFor('两三事'));
await tick(30);
tap(cellFor('O'));
await tick(30);
log('5. tmt html-host:', `"${tmt.style.display}"`, '| shell orb:', `"${document.querySelector('.shell-orb').style.display}"`, '| shell untouched:', `"${document.getElementById('float-shell').style.display}"`);

await openDock();
log('6. dock cells:', cells().map(c => label(c)).join(' / '));
tap(cellFor('千千结'));
await tick(120);
log('7. shadow tap:', taps.qqj, '| revealed during click:', `"${qqj.style.display}"`);
await tick(450);
log('8. re-hidden:', `"${qqj.style.display}"`);

await openDock();
tap(cellFor('两三事'));
await tick(120);
log('9. html-host tap:', taps.tmt);

await openDock();
tap(cellFor('O'));
await tick(120);
log('10. shell orb tap:', taps.orb);

await openDock();
tap(cellFor('千千结').querySelector('.tt-dock-remove'));
await tick(40);
log('11. release -> host display:', `"${qqj.style.display}"`, '| mark:', qqj.dataset.ttDockHidden ?? '(clean)');

await openDock();
tap(pop().querySelector('[data-action="pick"]'));
await tick(20);
tmtRoot.querySelector('button').dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
await tick(60);
log('12. pick mode -> tmt display:', `"${tmt.style.display}"`);

// 输入区胶囊：两层按钮（控制台 / 创意工坊）套在一个 stack 里
const shop = document.getElementById('transam-workshop');
const consolePill = document.getElementById('transam-console');
const stack = document.getElementById('transam-stack');

await openAdd();
log('13. add view:', cells().map(c => label(c)).join(' / '));
log('13b. container excluded:', !cells().some(c => label(c).includes('transam-stack')),
  '| both pills listed:', cells().some(c => label(c) === '创意工坊') && cells().some(c => label(c).includes('TRANS-AM')));
tap(cellFor('创意工坊'));
await tick(30);
log('14. workshop docked:', `"${shop.style.display}"`, '| console untouched:', `"${consolePill.style.display}"`, '| stack untouched:', `"${stack.style.display}"`);
await openDock();
tap(cellFor('创意工坊'));
await tick(120);
log('15. workshop tap:', taps.workshop, '| console taps:', taps.console);
await openDock();
tap(cellFor('创意工坊').querySelector('.tt-dock-remove'));
await tick(40);
log('16. workshop released:', `"${shop.style.display}"`);

// 点选模式：点在胶囊内部的文字上，必须收胶囊本身而不是外层 stack
await openDock();
tap(pop().querySelector('[data-action="pick"]'));
await tick(20);
consolePill.querySelector('span').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
await tick(60);
log('17. pick deepest -> console:', `"${consolePill.style.display}"`, '| stack untouched:', `"${stack.style.display}"`);

// 全部放回
await openDock();
const rel = pop().querySelector('[data-action="release-picks"]');
log('18. has release-all button:', Boolean(rel));
if (rel) tap(rel);
await tick(40);
log('18b. after release-all -> console:', `"${consolePill.style.display}"`);

// 拖入吞噬：按住悬浮件 → 拖到收纳图标 → 松手
const trig = document.getElementById('tt-dock-trigger');
trig.getBoundingClientRect = () => ({ left: 0, top: 0, right: 34, bottom: 34, width: 34, height: 34, x: 0, y: 0 });
const avatar = document.getElementById('float-avatar');
avatar.getBoundingClientRect = () => ({ left: 200, top: 400, right: 248, bottom: 448, width: 48, height: 48, x: 200, y: 400 });
const spare = document.createElement('div');
spare.id = 'spare-float';
spare.setAttribute('style', 'position:fixed;width:40px;height:40px;left:300px;top:300px;');
spare.textContent = '散件';
document.body.append(spare);
spare.getBoundingClientRect = () => ({ left: 300, top: 300, right: 340, bottom: 340, width: 40, height: 40, x: 300, y: 300 });
const pointer = (type, x, y, target) => target.dispatchEvent(new window.PointerEvent(type, {
  bubbles: true, composed: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
  isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y,
}));

if (pop()?.classList.contains('is-open')) { tap(trig); await tick(30); }
pointer('pointerdown', 224, 424, avatar);
await tick(320);
log('20. armed -> trigger highlighted:', trig.classList.contains('is-droptarget'));
pointer('pointermove', 120, 200, avatar);
await tick(20);
log('21. ghost shown:', Boolean(document.querySelector('.tt-dock-ghost')));
pointer('pointerup', 17, 17, avatar);
await tick(60);
log('22. dropped -> avatar display:', `"${avatar.style.display}"`, '| ghost gone:', !document.querySelector('.tt-dock-ghost'),
  '| highlight off:', !trig.classList.contains('is-droptarget'));
await openDock();
log('23. dock has avatar:', cells().some(c => label(c) === '头像'), '| cells:', cells().map(c => label(c)).join(' / '),
  '| state:', window.localStorage.getItem('tt-bottom-dock:state'));
if (pop()?.classList.contains('is-open')) { tap(trig); await tick(30); }

// 拖歪了不该收
pointer('pointerdown', 320, 320, spare);
await tick(320);
pointer('pointermove', 300, 620, spare);
await tick(20);
pointer('pointerup', 300, 620, spare);
await tick(40);
log('24. dropped outside -> spare still visible:', `"${spare.style.display}"`, '| ghost gone:', !document.querySelector('.tt-dock-ghost'));

// 老版本遗留：整层 stack 被当成收纳对象，应自动停用
const w2 = new Window({ url: 'http://localhost/' });
const d2 = w2.document;
d2.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
    <div id="transam-stack" style="position:absolute;left:120px;bottom:64px;display:flex;flex-direction:column;gap:6px;">
      <div id="transam-console" style="width:200px;height:40px;cursor:pointer;"><span>TRANS-AM 控制台</span></div>
      <div id="transam-workshop" style="width:150px;height:40px;cursor:pointer;"><span>创意工坊</span></div>
    </div>
  </div>
</div>`;
d2.getElementById('transam-console').addEventListener('click', () => {});
d2.getElementById('transam-workshop').addEventListener('click', () => {});
w2.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ selector: '#transam-stack', label: '控制台', mode: 'css', fp: { tag: 'div', classes: [], text: '' } }],
}));
w2.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(150);
const stack2 = d2.getElementById('transam-stack');
log('19. legacy container pick dropped:', `"${stack2.style.display}"`,
  '| console visible:', `"${d2.getElementById('transam-console').style.display}"`,
  '| css rule:', d2.getElementById('tt-dock-hide-style')?.textContent?.trim() || '(none)');
log('DONE');

/* ── 抗重建：控件被页面重建后要自动重新隐藏 ── */
const revive = document.createElement('div');
revive.id = 'revive-float';
revive.setAttribute('style', 'position:fixed;width:40px;height:40px;left:260px;top:120px;');
revive.textContent = '重建球';
document.body.append(revive);
revive.getBoundingClientRect = () => ({ left: 260, top: 120, right: 300, bottom: 160, width: 40, height: 40, x: 260, y: 120 });
await tick(140);
await openDock();
tap(pop().querySelector('[data-action="view-add"]'));
await tick(30);
const reviveCell = cells().find(c => label(c) === '重建球');
log('25. revive listed in add view:', Boolean(reviveCell));
if (reviveCell) { tap(reviveCell); await tick(40); }

// 页面/对话切换：旧节点整个被移除，插件重建出一个同 id 的新节点
revive.remove();
const revive2 = document.createElement('div');
revive2.id = 'revive-float';
revive2.setAttribute('style', 'position:fixed;width:40px;height:40px;left:260px;top:120px;');
revive2.textContent = '重建球';
document.body.append(revive2);
revive2.getBoundingClientRect = () => ({ left: 260, top: 120, right: 300, bottom: 160, width: 40, height: 40, x: 260, y: 120 });
await tick(1600);
log('26. rebuilt node auto-hidden:', `"${revive2.style.display}"`);

// 同款出现两份（插件重复挂载）也要一起藏
const revive3 = document.createElement('div');
revive3.id = 'revive-float';
revive3.setAttribute('style', 'position:fixed;width:40px;height:40px;left:340px;top:120px;');
revive3.textContent = '重建球';
document.body.append(revive3);
revive3.getBoundingClientRect = () => ({ left: 340, top: 120, right: 380, bottom: 160, width: 40, height: 40, x: 340, y: 120 });
await tick(1600);
log('27. duplicate instance hidden too:', `"${revive2.style.display}"`, '/', `"${revive3.style.display}"`);
revive2.remove();
revive3.remove();

/* ── 当前页面不存在的收纳项：淡掉并给准确提示，而不是假装能点 ── */
const homePanel = document.getElementById('transam-stack');
if (pop()?.classList.contains('is-open')) { tap(trig); await tick(20); }
await openDock();
if (!cells().some(c => label(c).includes('TRANS-AM'))) {
  tap(pop().querySelector('[data-action="view-add"]'));
  await tick(30);
  const pickCell = cells().find(c => label(c).includes('TRANS-AM'));
  if (pickCell) { tap(pickCell); await tick(40); }
}
tap(trig); await tick(20);   // 关掉
homePanel.style.display = 'none';   // 模拟：切到对话页后这块挂件被页面藏起来
await tick(160);
await openDock();
const cell2 = cells().find(c => label(c).includes('TRANS-AM'));
const consoleOff = Boolean(cell2?.classList.contains('is-off'));
if (cell2) { tap(cell2); await tick(40); }
homePanel.style.display = '';       // 回主页：挂件回来
await tick(160);
if (pop()?.classList.contains('is-open')) { tap(trig); await tick(20); }
await openDock();
const cell3 = cells().find(c => label(c).includes('TRANS-AM'));
log('28. off-page pick dimmed:', consoleOff, '| back on page recovers:', Boolean(cell3) && !cell3.classList.contains('is-off'),
  '| picks:', JSON.parse(window.localStorage.getItem('tt-bottom-dock:state') || '{}').picks?.map(p => p.label).join(','));
if (pop()?.classList.contains('is-open')) { tap(trig); await tick(20); }
log('DONE2');

/* ── 图标自我修复：错误记录不能把自己藏掉；底栏重建后图标要回来 ── */
const w3 = new Window({ url: 'http://localhost/' });
const d3 = w3.document;
d3.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="float-avatar" style="position:fixed;width:48px;height:48px;right:16px;bottom:80px;">头像</div>`;
w3.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [
    { key: 'id:tt-dock-trigger', label: '收纳图标', icon: '', mode: 'css', selector: '#tt-dock-trigger', fp: { tag: 'button', classes: ['tt-dock-trigger'], text: '' } },
    { key: 'id:float-avatar', label: '头像', icon: '', mode: 'css', selector: '#float-avatar', fp: { tag: 'div', classes: [], text: '头像' } },
  ],
}));
w3.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(200);
const t3 = d3.getElementById('tt-dock-trigger');
log('29. rogue self-pick dropped:', Boolean(t3), '| trigger display:', `"${t3?.style.display}"`,
  '| picks left:', JSON.parse(w3.localStorage.getItem('tt-bottom-dock:state') || '{}').picks?.map(p => p.label).join(','));
// TT 重建底栏：旧图标连同 rightSendForm 一起被换掉
const rsf3 = d3.getElementById('rightSendForm');
rsf3.replaceChildren();
const newBut = d3.createElement('div'); newBut.id = 'send_but'; rsf3.append(newBut);
t3.remove();
await tick(1600);
const t3b = d3.getElementById('tt-dock-trigger');
log('30. icon rebuilt after bottom-bar rebuild:', Boolean(t3b), '| in send bar:', t3b?.parentElement?.id);

// 选择器失效后不能拿"同标签同 class"去猜：猜错会把旁边的控制台一起藏掉
const pillA = d3.createElement('div');
pillA.id = 'stale-pill';
pillA.className = 'transam-pill';
pillA.setAttribute('style', 'position:absolute;left:120px;bottom:64px;width:120px;height:36px;cursor:pointer;');
pillA.textContent = '创意工坊';
const pillB = d3.createElement('div');
pillB.id = 'console-pill';
pillB.className = 'transam-pill';
pillB.setAttribute('style', 'position:absolute;left:120px;bottom:104px;width:160px;height:36px;cursor:pointer;');
pillB.textContent = 'TRANS-AM 控制台';
d3.getElementById('form_sheld').append(pillA, pillB);
pillA.getBoundingClientRect = () => ({ left: 120, top: 700, right: 240, bottom: 736, width: 120, height: 36, x: 120, y: 700 });
pillB.getBoundingClientRect = () => ({ left: 120, top: 660, right: 280, bottom: 696, width: 160, height: 36, x: 120, y: 660 });
const st3 = JSON.parse(w3.localStorage.getItem('tt-bottom-dock:state') || '{}');
st3.picks = [{ key: 'cls:transam-pill:', label: '创意工坊', icon: '', mode: 'css', selector: '#gone-workshop', fp: { tag: 'div', classes: ['transam-pill'], text: '' } }];
w3.localStorage.setItem('tt-bottom-dock:state', JSON.stringify(st3));
// 触发一次刷新（页面切换时就是这个时机）
rsf3.append(d3.createElement('div'));
await tick(200);
log('31. stale record does not hit neighbour:', `"${pillB.style.display}"`, '| target also untouched:', `"${pillA.style.display}"`);

// 记录被作废、节点却被藏着 → 下一次刷新必须放出来
pillA.dataset.ttDockHidden = '1';
pillA.style.setProperty('display', 'none', 'important');
rsf3.append(d3.createElement('div'));
await tick(1400);
log('32. orphan hidden node released:', `"${pillA.style.display}"`);

// 插件每一帧把 display 改回来时，仍然要看不见（visibility / opacity 一起压住）
const w4 = new Window({ url: 'http://localhost/' });
const d4 = w4.document;
d4.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="fighting-ball" style="position:fixed;width:48px;height:48px;right:20px;top:200px;">打架球</div>`;
const fight4 = d4.getElementById('fighting-ball');
fight4.getBoundingClientRect = () => ({ left: 320, top: 200, right: 368, bottom: 248, width: 48, height: 48, x: 320, y: 200 });
w4.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'id:fighting-ball', label: '打架球', icon: '', mode: 'css', selector: '#fighting-ball', fp: { tag: 'div', classes: [], text: '打架球' } }],
}));
w4.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
const before = { display: fight4.style.display, visibility: fight4.style.visibility, opacity: fight4.style.opacity };
fight4.style.setProperty('display', 'flex', 'important');   // 模拟插件夺回 display
await tick(1500);
log('33. widget fighting back stays invisible:', '| before:', JSON.stringify(before),
  '| after display:', `"${fight4.style.display}"`, '| visibility:', `"${fight4.style.visibility}"`, '| opacity:', `"${fight4.style.opacity}"`);
// 记录瞄错了节点（同名控件另有其人）：要改瞄真正看得见的那颗
const w5 = new Window({ url: 'http://localhost/' });
const d5 = w5.document;
d5.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="ghost-phone" style="position:fixed;width:48px;height:48px;right:20px;top:900px;display:none;">斗罗小手机</div>
<div id="real-phone" style="position:fixed;width:48px;height:48px;right:20px;top:300px;">斗罗小手机</div>`;
const real5 = d5.getElementById('real-phone');
real5.getBoundingClientRect = () => ({ left: 320, top: 300, right: 368, bottom: 348, width: 48, height: 48, x: 320, y: 300 });
w5.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'id:ghost-phone', label: '斗罗小手机', icon: '', mode: 'css', selector: '#ghost-phone', fp: { tag: 'div', classes: [], text: '斗罗小手机' } }],
}));
w5.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(2600);
log('34. retarget to the visible twin:', '| selector:', JSON.parse(w5.localStorage.getItem('tt-bottom-dock:state')||'{}').picks?.[0]?.selector,
  '| real:', `"${real5.style.display}"`, `"${real5.style.visibility}"`);
// 插件在自己的容器里重建那颗球：不能等整页刷新，必须当场补隐藏
const w6 = new Window({ url: 'http://localhost/' });
const d6 = w6.document;
d6.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="phone-layer" style="position:absolute;left:300px;top:280px;width:60px;height:60px;">
  <div id="ball-1" style="position:absolute;width:48px;height:48px;right:0;top:0;">斗罗小手机</div>
</div>`;
const layer6 = d6.getElementById('phone-layer');
const ball1 = d6.getElementById('ball-1');
const rect6 = () => ({ left: 320, top: 300, right: 368, bottom: 348, width: 48, height: 48, x: 320, y: 300 });
ball1.getBoundingClientRect = rect6;
layer6.getBoundingClientRect = () => ({ left: 300, top: 280, right: 360, bottom: 340, width: 60, height: 60, x: 300, y: 280 });
w6.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'id:ball-1', label: '斗罗小手机', icon: '', mode: 'css', selector: '#ball-1', fp: { tag: 'div', classes: [], text: '斗罗小手机' } }],
}));
w6.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
const ball2 = d6.createElement('div');
ball2.id = 'ball-2';
ball2.setAttribute('style', 'position:absolute;width:48px;height:48px;right:0;top:0;');
ball2.textContent = '斗罗小手机';
ball2.getBoundingClientRect = rect6;
ball1.remove();                       // 插件把旧球拆了，原地换了颗新的
layer6.append(ball2);
await tick(400);
const hidden35 = [ball2, layer6].some(node => node.style.display === 'none' || node.style.visibility === 'hidden');
log('35. ball rebuilt inside host re-hidden:', hidden35,
  '| ball:', `"${ball2.style.display}/${ball2.style.visibility}"`,
  '| host:', `"${layer6.style.display}/${layer6.style.visibility}"`);

// 长按收纳格只报诊断，不许把记录删掉（删记录 = 控件当场被放回去）
const w7 = new Window({ url: 'http://localhost/' });
const d7 = w7.document;
d7.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="press-ball" style="position:fixed;width:48px;height:48px;right:20px;top:200px;">斗罗小手机</div>`;
const pressBall = d7.getElementById('press-ball');
pressBall.getBoundingClientRect = () => ({ left: 320, top: 200, right: 368, bottom: 248, width: 48, height: 48, x: 320, y: 200 });
w7.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'id:press-ball', label: '斗罗小手机', icon: '', mode: 'css', selector: '#press-ball', fp: { tag: 'div', classes: [], text: '斗罗小手机' } }],
}));
w7.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
const cell7 = d7.querySelector('#tt-dock-pop .tt-dock-cell');
const ptr7 = (type) => cell7?.dispatchEvent(new w7.PointerEvent(type, { bubbles: true, clientX: 10, clientY: 10 }));
ptr7('pointerdown');
await tick(900);
ptr7('pointerup');
await tick(300);
const picks7 = JSON.parse(w7.localStorage.getItem('tt-bottom-dock:state') || '{}').picks || [];
log('36. long press keeps the record:', '| picks:', picks7.length, '| ball display:', `"${pressBall.style.display}"`);
// 球在 Shadow DOM 里、记录却是普通 css 选择器：light DOM 一个都搜不到，必须升级成 shadow 模式藏宿主
const w8 = new Window({ url: 'http://localhost/' });
const d8 = w8.document;
d8.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="phone-host" style="position:fixed;width:56px;height:56px;right:16px;top:300px;"></div>`;
const host8 = d8.getElementById('phone-host');
host8.getBoundingClientRect = () => ({ left: 320, top: 300, right: 376, bottom: 356, width: 56, height: 56, x: 320, y: 300 });
const root8 = host8.attachShadow({ mode: 'open' });
const wrap8 = d8.createElement('div');
wrap8.className = 'ph-wrap';
wrap8.setAttribute('style', 'width:48px;height:48px;');
wrap8.textContent = '斗罗小手机';
root8.append(wrap8);
w8.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'class:ph-wrap', label: '斗罗小手机', icon: '', mode: 'css', selector: 'div.ph-wrap', fp: { tag: 'div', classes: ['ph-wrap'], text: '斗罗小手机' } }],
}));
w8.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1600);
const st8 = JSON.parse(w8.localStorage.getItem('tt-bottom-dock:state') || '{}');
const p8 = st8.picks?.[0] || {};
log('37. shadow pick resolved:', `mode=${p8.mode}`, `hostSelector=${p8.hostSelector || '-'}`,
  '| host:', `"${host8.style.display}/${host8.style.visibility}"`, '| inner:', `"${wrap8.style.display}/${wrap8.style.visibility}"`);
// 收起来之后还能在收纳面板里点开它（shadow 模式：临时复活宿主层 + 派发点击 + 再藏回去）
const w9 = new Window({ url: 'http://localhost/' });
const d9 = w9.document;
d9.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="phone-host2" style="position:fixed;width:56px;height:56px;right:16px;top:300px;"></div>`;
const host9 = d9.getElementById('phone-host2');
host9.getBoundingClientRect = () => ({ left: 320, top: 300, right: 376, bottom: 356, width: 56, height: 56, x: 320, y: 300 });
const root9 = host9.attachShadow({ mode: 'open' });
const btn9 = d9.createElement('button');
btn9.className = 'ph-wrap';
btn9.setAttribute('style', 'width:48px;height:48px;');
btn9.textContent = '斗罗小手机';
let taps9 = 0;
btn9.addEventListener('click', () => { taps9 += 1; });
root9.append(btn9);
w9.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'class:ph-wrap2', label: '斗罗小手机', icon: '', mode: 'shadow', selector: '', hostSelector: '#phone-host2', innerSelector: 'button.ph-wrap', hideInner: false, fp: { tag: 'button', classes: ['ph-wrap'], text: '斗罗小手机' } }],
}));
w9.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
d9.getElementById('tt-dock-trigger')?.dispatchEvent(new w9.MouseEvent('click', { bubbles: true }));
await tick(200);
const cell9 = [...d9.querySelectorAll('#tt-dock-pop .tt-dock-cell')].find(node => node.dataset.pick === 'class:ph-wrap2');
cell9?.dispatchEvent(new w9.MouseEvent('click', { bubbles: true }));
await tick(2000);
log('38. tap a hidden shadow pick:', '| taps:', taps9, '| host back to hidden:', `"${host9.style.display}/${host9.style.visibility}"`);
// 点开后控件变大：不能立刻收回去（否则内容只蹦一下）；等它自己收起再藏
const w10 = new Window({ url: 'http://localhost/' });
const d10 = w10.document;
d10.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="phone-host3" style="position:fixed;width:56px;height:56px;right:16px;top:300px;"></div>`;
const host10 = d10.getElementById('phone-host3');
let open10 = false;
host10.getBoundingClientRect = () => (open10
  ? { left: 40, top: 80, right: 340, bottom: 600, width: 300, height: 520, x: 40, y: 80 }
  : { left: 320, top: 300, right: 376, bottom: 356, width: 56, height: 56, x: 320, y: 300 });
const root10 = host10.attachShadow({ mode: 'open' });
const btn10 = d10.createElement('button');
btn10.className = 'ph-round';
btn10.setAttribute('style', 'width:48px;height:48px;');
btn10.textContent = '斗罗小手机';
btn10.addEventListener('click', () => { open10 = true; });
root10.append(btn10);
w10.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'class:ph-round', label: '斗罗小手机', icon: '', mode: 'shadow', selector: '', hostSelector: '#phone-host3', innerSelector: 'button.ph-round', hideInner: false, fp: { tag: 'button', classes: ['ph-round'], text: '斗罗小手机' } }],
}));
w10.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
d10.getElementById('tt-dock-trigger')?.dispatchEvent(new w10.MouseEvent('click', { bubbles: true }));
await tick(200);
const cell10 = [...d10.querySelectorAll('#tt-dock-pop .tt-dock-cell')].find(node => node.dataset.pick === 'class:ph-round');
cell10?.dispatchEvent(new w10.MouseEvent('click', { bubbles: true }));
await tick(1900);
const stayOpen = host10.style.display !== 'none';
open10 = false;                       // 用户把手机收起来了
await tick(2000);
log('39. stays open while widget is open:', stayOpen, '| closed again:', `"${host10.style.display}"`);
// 面板挂到 body 上（球自己不长大）：第一枪就算生效，球必须立刻藏回去，面板留在页面上
const w11 = new Window({ url: 'http://localhost/' });
const d11 = w11.document;
d11.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<button id="modal-ball" style="position:fixed;width:44px;height:44px;right:20px;top:240px;">控制台球</button>`;
const modalBall = d11.getElementById('modal-ball');
modalBall.getBoundingClientRect = () => ({ left: 320, top: 240, right: 364, bottom: 284, width: 44, height: 44, x: 320, y: 240 });
modalBall.addEventListener('click', () => {
  if (d11.getElementById('modal-panel')) return;
  const panel = d11.createElement('div');
  panel.id = 'modal-panel';
  panel.textContent = '控制台面板';
  d11.body.append(panel);
});
w11.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'id:modal-ball', label: '控制台球', icon: '', mode: 'css', selector: '#modal-ball', fp: { tag: 'button', classes: [], text: '控制台球' } }],
}));
w11.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
d11.getElementById('tt-dock-trigger')?.dispatchEvent(new w11.MouseEvent('click', { bubbles: true }));
await tick(200);
const cell11 = [...d11.querySelectorAll('#tt-dock-pop .tt-dock-cell')].find(node => node.dataset.pick === 'id:modal-ball');
cell11?.dispatchEvent(new w11.MouseEvent('click', { bubbles: true }));
await tick(1800);
log('40. foreign panel opens, ball stays hidden:', `"${modalBall.style.display}"`,
  '| panel:', Boolean(d11.getElementById('modal-panel')));

// 只在"看得见"时才认手指的控件：第一枪落空，第二枪（还原后派发）必须打得中，并且开着不收回
const w12 = new Window({ url: 'http://localhost/' });
const d12 = w12.document;
d12.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<button id="shy-ball" style="position:fixed;width:44px;height:44px;right:20px;top:200px;">害羞球</button>`;
const shy = d12.getElementById('shy-ball');
let open12 = false;
shy.getBoundingClientRect = () => (open12
  ? { left: 40, top: 80, right: 340, bottom: 500, width: 300, height: 420, x: 40, y: 80 }
  : { left: 320, top: 200, right: 364, bottom: 244, width: 44, height: 44, x: 320, y: 200 });
shy.addEventListener('click', () => {
  if (w12.getComputedStyle(shy).display === 'none') return;   // 藏起来时它不认
  open12 = true;
});
w12.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'id:shy-ball', label: '害羞球', icon: '', mode: 'css', selector: '#shy-ball', fp: { tag: 'button', classes: [], text: '害羞球' } }],
}));
w12.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
d12.getElementById('tt-dock-trigger')?.dispatchEvent(new w12.MouseEvent('click', { bubbles: true }));
await tick(200);
const cell12 = [...d12.querySelectorAll('#tt-dock-pop .tt-dock-cell')].find(node => node.dataset.pick === 'id:shy-ball');
cell12?.dispatchEvent(new w12.MouseEvent('click', { bubbles: true }));
await tick(2000);
log('41. shy widget opened on second shot:', open12, '| still visible:', shy.style.display !== 'none');
// 斗罗小手机的真实结构：0×0 的 #dlph-host → 开放 shadow → .ph-wrap[data-open] → .ph-fab
const w13 = new Window({ url: 'http://localhost/' });
const d13 = w13.document;
d13.body.innerHTML = `
<div id="sheld">
  <div id="chat"></div>
  <div id="form_sheld">
    <div id="send_form"><div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but"></div></div></div>
  </div>
</div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>
<div id="dlph-host" style="position:fixed;left:0;top:0;width:0;height:0;z-index:31000;"></div>`;
const dlph = d13.getElementById('dlph-host');
dlph.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 });
const root13 = dlph.attachShadow({ mode: 'open' });
root13.innerHTML = '<div class="ph-wrap" data-open="0"><div class="ph-stage" hidden></div><button class="ph-fab" type="button" aria-label="斗罗小手机"><span>phone</span></button></div>';
const wrap13 = root13.querySelector('.ph-wrap');
const fab13 = root13.querySelector('.ph-fab');
fab13.addEventListener('click', () => {
  wrap13.setAttribute('data-open', wrap13.getAttribute('data-open') === '1' ? '0' : '1');
});
w13.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [{ key: 'shadow:dlph', label: '斗罗小手机', icon: '', mode: 'shadow', selector: '', hostSelector: '#dlph-host', innerSelector: 'div.ph-wrap', hideInner: false, fp: { tag: 'div', classes: ['ph-wrap'], text: '斗罗小手机' } }],
}));
w13.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
d13.getElementById('tt-dock-trigger')?.dispatchEvent(new w13.MouseEvent('click', { bubbles: true }));
await tick(200);
const cell13 = [...d13.querySelectorAll('#tt-dock-pop .tt-dock-cell')].find(node => node.dataset.pick === 'shadow:dlph');
cell13?.dispatchEvent(new w13.MouseEvent('click', { bubbles: true }));
await tick(1800);
const opened13 = wrap13.getAttribute('data-open') === '1';
const visible13 = dlph.style.display !== 'none';
wrap13.setAttribute('data-open', '0');           // 用户收起手机
await tick(1600);
log('42. dlph phone: opened:', opened13, '| host visible while open:', visible13, '| hidden after close:', `"${dlph.style.display}"`);
// 主页净化：版本号串与默认欢迎页按文字识别后藏掉，且不依赖聊天界面存在
const hiddenUp = (node, depth = 3) => {
  let cur = node;
  for (let i = 0; cur && i <= depth; i += 1, cur = cur.parentElement) {
    if (cur.style?.display === 'none' || cur.style?.visibility === 'hidden') return cur;
  }
  return null;
};
const w14 = new Window({ url: 'http://localhost/' });
const d14 = w14.document;
d14.body.innerHTML = `
<div id="top-settings-holder"><div class="drawer-header"><div class="drawer-title">TauriTavern 2.5.0 'main' (342b44824e89)</div></div>
  <div class="drawer-body"><button id="some-button">设置</button></div></div>
<div id="chat">
  <div class="mes" id="welcome-mes">
    <div class="ch_name">Assistant</div>
    <div class="mes_text">如果你已连接到 API，试着问我一些问题吧！ 提示：从他们的“更多...”菜单中将任何角色设置为你的欢迎页面助手。</div>
  </div>
</div>`;
const version14 = d14.querySelector('.drawer-title');
const welcome14 = d14.getElementById('welcome-mes');
const holder14 = d14.getElementById('top-settings-holder');
w14.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [],
  picks: [],
  cleans: [
    { key: 'smart:version', label: '顶部版本号', smart: 'version' },
    { key: 'smart:welcome', label: 'Assistant 欢迎页', smart: 'welcome' },
  ],
}));
w14.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
const hidden14 = hiddenUp(version14);
log('43. home cleaned:', '| version hidden:', Boolean(hidden14), `(${hidden14?.className || '-'})`,
  '| welcome:', `"${welcome14.style.display}/${welcome14.style.visibility}"`,
  '| holder intact:', `"${holder14.style.display}"`, '| button intact:', `"${d14.getElementById('some-button').style.display}"`);

// 插件把 display 改回来也不许复活；从面板里 × 掉之后必须真的回来
hidden14?.style.setProperty('display', 'block', 'important');
await tick(700);
const kept14 = hidden14?.style.display;
d14.getElementById('tt-dock-trigger')?.dispatchEvent(new w14.MouseEvent('click', { bubbles: true }));
await tick(200);
const cleanBtn14 = d14.querySelector('#tt-dock-pop [data-action="view-clean"]');
cleanBtn14?.dispatchEvent(new w14.MouseEvent('click', { bubbles: true }));
await tick(200);
const remove14 = d14.querySelector('#tt-dock-pop .tt-dock-remove[data-clean="smart:version"]');
remove14?.dispatchEvent(new w14.MouseEvent('click', { bubbles: true }));
await tick(500);
log('44. clean holds then releases:', '| kept hidden:', `"${kept14}"`,
  '| panel reached:', Boolean(cleanBtn14), Boolean(remove14),
  '| released:', `"${hidden14?.style.display}"`);

// 净化路径不许碰到酒馆核心控件与扩展自己的 UI
const w15 = new Window({ url: 'http://localhost/' });
const d15 = w15.document;
d15.body.innerHTML = `
<div id="sheld"><div id="chat"></div><div id="form_sheld"><div id="send_form">
<div id="leftSendForm"></div><div id="send_textarea"></div><div id="rightSendForm"><div id="send_but">send</div></div>
</div></div></div>
<div id="extensionsMenu" style="display:none;"><div class="list-group-item"><span>同步面板</span></div></div>`;
w15.localStorage.setItem('tt-bottom-dock:state', JSON.stringify({
  added: [], picks: [], cleans: [{ key: 'clean:#send_but', label: '发送', selector: '#send_but' }],
}));
w15.eval(fs.readFileSync(indexPath, 'utf8'));
await tick(1400);
log('45. clean refuses core controls:', `"${d15.getElementById('send_but').style.display}"`,
  '| trigger alive:', Boolean(d15.getElementById('tt-dock-trigger')));
log('DONE3');

// 冒烟跑完后主动退出：happy-dom 内部定时器不会自己释放
process.exit(0);
