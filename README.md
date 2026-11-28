# 底栏收纳助手 (tt-bottom-dock)

TauriTavern / SillyTavern 的纯前端第三方扩展。

发送小飞机左侧只有一个**收纳图标**，点开是贴着它弹出的面板。**面板默认是空的**——不自动包含任何东西，你收什么才有什么。

收进面板的东西，会同时从原处消失：

- 魔棒菜单里的项 → 从魔棒菜单隐藏（`display:none`，容器空了连容器一起收）
- 页面悬浮层（头像浮标、插件控制台等）→ 原按钮隐藏

点 × 就放回去，原处恢复显示。

## 安装

**Git 安装（推荐）**

设置 → 扩展 →「安装扩展」，填：

```
https://github.com/stttwq/tauritavern-bottom-dock
```

不填分支，TT 按远端 `HEAD` 解析；装完在扩展列表启用，然后重载前端。

**本地放置**

放到 `数据目录/default-user/extensions/third-party/tt-bottom-dock/`，根目录必须有 `manifest.json`。

## 两个视图

**收纳（默认）**：只显示你已经收进来的东西，分成「已收纳」「悬浮件」两段。

- 点格子：执行（等同点原菜单行 / 原悬浮按钮）
- 点格子右上 ×：放回原处，恢复显示
- 长按格子：同上

**添加**：可收的候选，两段。

- **魔棒菜单**：还没收的项，点一下即收进来，同时从魔棒菜单消失
- **页面悬浮层**：扫描页面上固定定位的小元件（宽 16–280px、高 16–380px），点一下即收纳
  ——这是给点选模式点不到的东西准备的兜底：`pointer-events:none` 的浮层、被别的层盖住、嵌套太深都点不到，但能扫到

底部：`＋ 添加` / `收纳悬浮件`（点选模式）/ `← 返回`。
长按收纳图标本身也能直接进点选模式。

## 为什么有的东西收不进去

按出现频率排：

1. **球在 Shadow DOM 里**：外层只是宿主，真按钮在 `shadowRoot` 内，对着宿主点 `click` 没有任何反应。→ 0.5.0 起扫描会穿透开放 Shadow DOM，点的时候按完整手指序列打到里面的 `button`。
2. **宿主挂在 `<html>` 下**：不在 `body` 里，旧版只扫 `body` 所以永远看不到（两三事 `#tmt-fab-host` 就是这种）。→ 0.5.0 覆盖 `document.documentElement` 和 `#sheld`。
3. **贴在输入框上的胶囊**（「创意工坊」「TRANS-AM 控制台」这类）：在 `#form_sheld` 里，旧版为了不误收发送键，把整块输入区跳过了，所以既扫不到也点不到。→ 0.6.0 增加「输入区按钮」扫描，点选模式也能收页面上的小控件；发送键、三横菜单、魔棒、继续这些核心控件永远不收。
4. **透明 fixed 壳 + absolute 球**：满屏 `pointer-events:none` 的挂载层里放一个 `position:absolute` 的球，旧版因为"壳太大"直接跳过、也不往下看。→ 0.5.0 遇到这种壳会往下钻，把里面的球收进来（只藏球，壳不动）。
5. **只监听 `pointerdown`/`mousedown`**：只派发 `click` 收进去也点不动。→ 0.5.0 派发完整序列，并临时把 `setPointerCapture` 换成空函数。
6. **`pointer-events: none` 且没有任何子级**：事件直接穿过去，点选拿不到它。→ 用「添加 → 页面悬浮层」扫。
7. **在 iframe 里**：跨文档，扩展只能管主文档。→ 无法收纳，这是硬边界。

点选模式下如果点到了页面空白，会按坐标反查最近的悬浮件；查不到提示「这里没有可收纳的控件」，不会乱收。

注意：被收纳的按钮如果是**正常排版里的行内元素**（不是浮层），藏起来之后它原来占的那块位置会空着，周围按钮不会自动补位——这是原样保留布局的结果，不是 bug。

## 从 st-mate 学到的几点

这版的扫描和点击逻辑参考了 [st-mate](https://github.com/ayan-atelier/st-mate) 的悬浮件收纳实现，几处关键结论：

- **深度扫描要穿透开口 Shadow DOM**，且只往下钻 5 层——再深就是球自己的内部结构了
- **宿主和球要分开对待**：能整块藏宿主的就藏宿主；宿主里还挂面板的（柏宝书 / 柏宝绘那种 `*-app-host`）只能藏里面的球，否则会把面板一起藏掉
- **点之前先把节点临时"复活"**：`display` 恢复正常但保持 `visibility:hidden` + `pointer-events:none`，布局和事件都在，又不会闪一下；点完再重新藏回去
- **点球之前把坐标对齐**（普通 light DOM 的球可以把它的锚点挪到收纳图标旁边，让弹出的面板贴着图标），Shadow 内部的球不要动它的坐标，否则会破坏它自己的位置记忆

## 它是怎么实现的

```
魔棒菜单 #extensionsMenu
   └─ .list-group-item / .extension_container > *
        └─ { key, label, icon } ──(收进来 / 放回)──▶ 行 display:none / 恢复
                                 └─ 点格子 ──▶ fireClick(原元素)
```

- `fireClick` 优先调原生 `element.click()`，它能带上 `<label>` 包 `<input>` 这类默认行为；失败才退回 `dispatchEvent`
- 隐藏状态不持久化到 DOM 属性上，每次 `refresh()` 按 `state.added` 重新套用；插件重渲染后能自己长回来
- `MutationObserver` 同时监听 `#extensionsMenu` 的 `childList` 与 `style`，所以我们自己写入的隐藏不会叠加成死循环（写入前会判断当前值）
- 定位不缓存 DOM 引用：按 key（元素 id，或「容器 id + 可见文本」）实时查找
- 悬浮件收纳 = 注入 `选择器{display:none!important}`；CSS 规则对新创建的同款节点同样生效
- 面板位置由 `getBoundingClientRect()` 计算，右缘对齐图标、向上弹，宽度 `min(360px, 屏宽-16)`

## 数据

优先 `api.extension.store`（namespace `tt-bottom-dock`，key `dock-v1`），落在
`数据目录/_tauritavern/extension-store/tt-bottom-dock/`；无原生桥时退回 `localStorage`。

```json
{
  "added": ["id:tt_sync_item", "c:data_bank_wand_container:打开数据库"],
  "usage": { "c:root:楼层管理器": 3 },
  "picks": [{ "selector": "#float-launcher", "label": "悬浮插件", "icon": "fa-wand-sparkles",
              "fp": { "tag": "div", "classes": ["floaty"], "text": "悬浮插件" } }]
}
```

`fp` 是指纹：选择器失效时按标签名 + class + 短文本兜底匹配。

0.4.0 会把 0.3.x 的 `pinned` 迁移成 `added`（那一批是你明确想留的），没有 `pinned` 的老数据则视为空面板。

## 版本

- 0.1.0：底栏条 + 面板
- 0.2.0：悬浮件改到发送键左侧
- 0.3.0：取消底栏条，单个图标 + 弹出面板
- 0.4.0：**默认空、手动添加**；收纳后从魔棒菜单隐藏、放回恢复；新增「页面悬浮层」扫描兜底；点击改用原生 `click()`
- 0.5.0：穿透 Shadow DOM、`<html>` 下宿主与透明 fixed 壳；点击改完整指针序列；Shadow 里改用内联隐藏（document 级 CSS 打不进去）；顺手修掉收纳格取值是对象导致点了没反应的问题
- 0.6.0：新增「输入区按钮」扫描（创意工坊这类贴在输入框上的胶囊），点选模式可收任意小控件；核心控件（发送 / 三横 / 魔棒 / 继续）保护
- 0.6.1：收纳图标改用 `--bottomFormBlockSize` / `--bottomFormIconSize`，与发送键同尺寸
