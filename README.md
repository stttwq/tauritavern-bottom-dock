# 底栏收纳助手 (tt-bottom-dock)

TauriTavern / SillyTavern 的纯前端第三方扩展。

发送小飞机左侧只有一个**收纳图标**，点开是一个贴边弹出的小面板，里面装着：

- 从魔棒菜单 `#extensionsMenu` 采集到的全部快捷入口（同步面板、请求查看器、打开数据库、楼层管理器、柏宝书、变量管理器、日志查看器……）
- 被「点选收纳」藏起来的悬浮件（右侧头像浮标、插件控制台圆形按钮等）

**不额外占一行**，不移动、不改写任何插件自己的 DOM，只做「采集 + 代理点击」，撤销即恢复原样。

## 安装

**Git 安装（推荐）**

设置 → 扩展 →「安装扩展」，填：

```
https://github.com/stttwq/tauritavern-bottom-dock
```

不填分支，TT 按远端 `HEAD` 解析；装完在扩展列表启用，然后重载前端。

**本地放置**

把整个目录放到 `数据目录/default-user/extensions/third-party/tt-bottom-dock/`，
根目录必须有 `manifest.json`。Android 上可用
`adb push tt-bottom-dock <数据目录>/default-user/extensions/third-party/`。

## 用法

打开收纳图标（点一下）：

- **点格子**：执行对应功能，等同于点原菜单行 / 原悬浮按钮
- **长按格子**：快捷入口 → 固定/取消固定（固定的排最前）；已收纳悬浮件 → 撤销收纳并恢复显示
- **×（格子右上角）**：只出现在悬浮件格子上，撤销收纳
- **＋ 收纳悬浮件**：进入点选模式，再点页面上任意悬浮按钮，它就消失并出现在面板里
- **重置排序**：清掉固定与使用次数
- 长按收纳图标本身：直接进入点选模式，省一次点击
- 点面板外任意位置 / 按返回键 / Esc：关闭

使用次数会被记录，常用项自动排到前面。

## 它是怎么实现的

```
魔棒菜单 #extensionsMenu
   └─ .list-group-item / .extension_container > *
        └─ 采集为 { key, label, icon } ──▶ 面板格子 ──(MouseEvent click, bubbles)──▶ 原元素
```

- 采集用 `MutationObserver` 监听 `#extensionsMenu`，插件动态增删菜单项会自动重排
- 定位不缓存 DOM 引用：按 key（元素 id，或「容器 id + 可见文本」）在点击时重新查活节点
- 悬浮件收纳 = 注入一条 `选择器{display:none!important}` 的 `<style>`；CSS 规则对新创建的同款节点同样生效
- 面板位置在打开时按图标的 `getBoundingClientRect()` 计算，右缘对齐、向上弹，窄屏自动收窄；
  `resize` 与 TT 的 `tt-window-changed` 都会重新定位
- 图标插在 `#rightSendForm` 的第一个位置，即 `#send_but` 之前；它是个 `button`，不会命中上游
  `#rightSendForm > div:not(.mes_stop)` 的固定尺寸规则

## 数据存在哪

优先写 TauriTavern 原生扩展存储：`api.extension.store`，namespace `tt-bottom-dock`，key `dock-v1`，
落在 `数据目录/_tauritavern/extension-store/tt-bottom-dock/`，随数据目录备份与迁移。
没有原生桥时退回 `localStorage`。

```json
{
  "enabled": true,
  "pinned": ["id:tt_sync_item", "c:data_bank_wand_container:打开数据库"],
  "usage": { "c:root:楼层管理器": 7 },
  "picks": [{ "selector": "#float-launcher", "label": "悬浮插件", "icon": "fa-wand-sparkles",
              "fp": { "tag": "div", "classes": ["floaty"], "text": "悬浮插件" } }],
  "maxAuto": 4
}
```

`fp` 是指纹：选择器失效时（插件重渲染换了 id 或 class 顺序）按标签名 + class + 短文本兜底匹配。

## 已知边界

1. **只代理点击，不搬 DOM**。搬节点会破坏依赖父级、依赖自身位置的插件。
   代价是依赖「按钮可见」才初始化的插件不会被重新触发。
2. **被收纳的悬浮件如果是面板的祖先节点**，面板会被一起隐藏。收纳后点格子没反应就是这种情况：
   撤销，改收它的父级包裹，或提供精确选择器。
3. **选择器可能失效**。已加指纹兜底；仍匹配不到时点格子会提示，长按重新点选即可。
4. **魔棒菜单里的项不会被删掉**，只是你不用再打开它。要真正精简原菜单，用 TT 自带的
   设置 → 开发 → 管理快捷入口（只覆盖它内置那几项）。
5. **桌面端也能用**，但面板贴着发送键弹出，桌面端窗口较宽时会收窄到 360px。
6. 不处理页面之外的悬浮层（系统通知、Android 前台服务通知），那些不属于 DOM。

## 版本

- 0.1.0：底栏条 + 面板、固定/频次排序、点选收纳、持久化
- 0.2.0：悬浮件改为发送键左侧独立图标位；新增指纹兜底
- 0.3.0：取消底栏条，改为「单个收纳图标 + 贴边弹出面板」，所有收纳项都在面板里
