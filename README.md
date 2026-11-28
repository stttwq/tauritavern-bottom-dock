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

1. **`pointer-events: none`**：事件直接穿过去，点选拿不到它。→ 用「添加 → 页面悬浮层」扫出来挑。
2. **被别的浮层盖住**：点选拿到的是上面那层。→ 同上，或先收掉挡路的那个。
3. **在 iframe / Shadow DOM 里**：跨文档拿不到，扩展只能管主文档。→ 无法收纳，这是硬边界。
4. **靠 `pointerdown`/`mousedown` 而不是 `click` 触发**：收纳后点格子不会有反应。→ 可以收，但点不动。
5. **本身就是表单控件（滑块、下拉、输入框）**：它不是"动作"，收进去没有意义。

点选模式下如果点到了页面空白，扩展会按坐标反查最近的固定定位元件；查不到会提示「这里没有可收纳的悬浮层」，不会乱收。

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
