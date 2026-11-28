# 底栏收纳助手 (tt-bottom-dock)

给 TauriTavern / SillyTavern 用的纯前端第三方扩展：

- **魔棒菜单**里不常用的快捷入口 → 收进输入框上方的一条底栏
- **页面右侧那些悬浮按钮/浮窗**（头像浮标、插件控制台、圆形启动器等）→ 点选收纳后变成图标，排在**发送小飞机左侧**

不移动、不改写任何插件自己的 DOM，只做「采集 + 代理点击」，所以撤销后一切恢复原样。

## 安装

**本地放置（推荐调试用）**

1. 把整个 `tt-bottom-dock` 文件夹放到数据目录下的 `default-user/extensions/third-party/`，即：
   `…/default-user/extensions/third-party/tt-bottom-dock/{manifest.json,index.js,style.css}`
2. 设置 → 扩展 → 重载页面（或点 TauriTavern 设置 → 开发 → 重载前端）
3. 在扩展列表里启用它

数据目录的实际位置见 TauriTavern 设置 → 系统（数据目录）。Android 上大致是
`/storage/emulated/0/Android/data/com.tauritavern.client/files/data`，可用
`adb push tt-bottom-dock <数据目录>/default-user/extensions/third-party/` 推进去。

**Git 安装**

这个扩展没有服务端依赖，把文件夹推到任意 http(s) Git 仓库，用扩展管理里的「安装扩展」填仓库地址即可（TT 只接受匿名 http(s) remote，不支持 zip 直装）。

## 用法

**魔棒菜单项（底栏）**

- **点 chip**：等同于点魔棒菜单里那一行，原样触发插件自己的逻辑
- **长按 chip**：固定 / 取消固定（固定的项排在前面）
- **「全部」**：打开面板，网格里是所有采集到的快捷入口，点按执行，长按固定

**悬浮件（发送键左侧）**

- 打开面板点「＋ 点选收纳悬浮件」，然后点页面上任意一个悬浮按钮/浮窗，它就消失
- 消失的东西会变成一个 30px 圆形图标，插在发送小飞机**左边**（`#rightSendForm` 里、`#send_but` 之前）
- 点这个图标等于点原来的悬浮按钮；长按图标直接撤销收纳、恢复显示
- 没有收纳任何悬浮件时，这个图标位完全不占位置
- 面板里同一批图标右侧的 × 也是撤销入口

**其它**

- **停用底栏**：只留一个「收纳」把手，随时可再打开（发送键左侧的图标不受影响，否则被收纳的按钮就再也点不到了）

使用频次会被记录，没有被固定时，用得最多的几项会自动出现在底栏（默认 4 个）。

## 它是怎么实现的

```
魔棒菜单 #extensionsMenu
   └─ .list-group-item / .extension_container > *
        └─ 采集为 { key, label, icon }
              └─ 底栏 chip ──(MouseEvent click, bubbles)──▶ 原元素
```

- 采集用 `MutationObserver` 监听 `#extensionsMenu` 的 childList，插件动态增删菜单项会自动重排
- 定位不缓存 DOM 引用，按 key（元素 id，或「容器 id + 可见文本」）在点击时重新查活节点，插件重渲染后不会点到空气
- 悬浮件收纳 = 注入一条 `选择器{display:none!important}` 的 `<style>`，点的是被隐藏的原元素，事件照样派发；CSS 规则对新创建的同款节点同样生效
- 悬浮件图标插在 `#rightSendForm` 的第一个位置，即 `#send_but` 之前；空列表时整个槽位 `display:none`
- 底栏插在 `#sheld` 里、`#form_sheld` 之前，参与 flex 布局，键盘弹出/收起时跟着输入区走，不用算 `visualViewport`
- 编辑消息时 `#chat` 带 `data-tt-text-focus`，底栏同步收起（`is-typing`），不占键盘空间

## 数据存在哪

优先写 TauriTavern 的原生扩展存储：`api.extension.store`，namespace `tt-bottom-dock`，key `dock-v1`，
落在 `数据目录/_tauritavern/extension-store/tt-bottom-dock/`，随数据目录一起备份、迁移。
没有原生桥时（比如纯浏览器 SillyTavern）退回 `localStorage`。

结构：

```json
{
  "enabled": true,
  "pinned": ["id:tt_sync_item", "c:data_bank_wand_container:打开数据库"],
  "usage": { "c:root:楼层管理器": 7 },
  "picks": [{ "selector": "#float-launcher", "label": "悬浮插件", "icon": "fa-wand-sparkles",
              "fp": { "tag": "div", "classes": ["floaty"], "text": "" } }],
  "maxAuto": 4
}
```

## 已知边界

1. **只代理点击，不搬 DOM**。这是刻意的：搬走节点会破坏依赖父级、依赖自身位置的插件。
   代价是有些插件的行为依赖「按钮可见」才会初始化，这种情况它不会被重新触发。
2. **被收纳的悬浮件如果是面板的祖先节点**，面板会被一起隐藏。判断方法：收纳后点 chip，面板没出现 → 撤销它，
   改为收纳它的父级包裹，或者干脆不收纳这个。
3. **选择器可能失效**。插件重渲染后 `#id` 一般还在，但 class 路径可能变。0.2.0 起会同时存一份指纹
   （标签名 + class + 短文本）做兜底匹配；仍匹配不到时点图标会提示，长按图标重新点选即可。
4. **魔棒菜单里的项不会被从原菜单删掉**，只是你不需要再打开它。想真正精简原菜单，用 TauriTavern 自带的
   设置 → 开发 → 管理快捷入口（只对 TT 内置的那几项有效）。
5. **桌面端也能用**，但底栏只在聊天界面出现；桌面端空间充裕时建议 `maxAuto` 调小或直接停用。
6. 不处理「页面之外」的悬浮层（比如系统通知、Android 前台服务通知），那些不属于 DOM。

## 版本

- 0.1.0：采集、底栏、面板、固定/频次排序、点选收纳、持久化
- 0.2.0：悬浮件改为发送键左侧的独立图标位；新增指纹兜底匹配；底栏不再混放悬浮件
