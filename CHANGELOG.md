# Changelog

## v3.21.4 (2027-01-02)

- 首页「基础设施」主机卡新增 Docker 容器运行状态徽章（复用宿主机只读体检结果展示运行/总数与异常提醒，保持容器零特权隔离）
- 「代理分流」新增一键清空历史统计按钮（带二次确认）并记住上次选择的子标签、时间周期、排行维度与连接筛选
- 清理前端遗留空壳代码引用，并补回手机端长按设备卡片的轻微按压缩放反馈

## v3.21.3 (2027-01-02)

- 修复手机端「代理分流 → 规则明细」卡片横向挤成一行的排版错乱，并为终端与分流拉取补齐 10 秒超时防止切网假死
- 修复基础设施 3 秒实时刷新在切后台/弱网中止时误报采集异常、离线误显绿色实时、节点异常时绕过退避并冲刷历史曲线，以及多节点/后台刷新覆盖最新实时数据与告警抖动问题
- 修复点击抽屉关闭按钮或蒙层未清除拓扑选中、qB 监控短切页后停更、体检首次失败永久锁死、客户端改名 15 秒内不落盘、版本更新横幅被覆盖与重复刷新，以及局域网设备 HEAD 超时无法回退 GET 和分流历史写盘紧凑化

## v3.21.2 (2027-01-02)

- 首页「基础设施」本地主机卡升级为实时显示（局域网每 3 秒、远程每 10 秒自动静默刷新 CPU、内存、存储、负载、网卡网速与进程，切后台自动暂停，不增加远端 SSH 与历史曲线负担）
- 修复健康节点 30 秒后误显黄色「缓存」标签的问题，正常实时刷新时展示清晰绿点「实时」状态

## v3.21.1 (2027-01-02)

- 修复桌面端「基础设施」与「全链路健康体检」因容器查询自匹配失效导致的单卡拉宽空洞问题，恢复双卡并排对齐排版
- 为主机运行卡新增实时负载、内存与存储已用总量、网卡吞吐、剩余存储、活跃进程、CPU 核心架构与系统内核等参数展示，并支持浅深双主题与手机端自适应

## v3.21.0 (2027-01-01)

- 修复竖排拓扑关闭详情抽屉后画布变暗卡死、设置页 iOS 输入缩放与开关错位、异常横幅遮挡抽屉及配置损坏时管理员口令丢失问题
- 全面瘦身前端并清理约 406 KB 遗留死代码与旧设备图，新增轻量 64px 网站图标并修复升级时重复下载与重复轮询问题
- 将 qBittorrent 与代理分流升级为非阻塞后台刷新，大幅降低分流高频写盘并修复重启重算、探针回退耗时、24 小时宽带断崖及离线终端脏速率
- 补齐手机端「终端」普通设备详情抽屉与频段徽章、修复首页卡片排版与锚点留白，并为「分流」页补齐规则移动卡片与触控热区优化

## v3.20.41 (2027-01-01)

- 全面统一手机端设置页字号层级与 UI 排版，修复下拉框和输入框字体过大、控件错位、按钮孤行、备份大号等宽字体及触屏残余灰底问题

## v3.20.40 (2027-01-01)

- 重构手机竖排拓扑 UI：消除链路标签压盖图标、改用左右双栏紧凑行布局让全网节点一屏完整固定呈现并锁定画布位置

## v3.20.39 (2027-01-01)

- 手机端拓扑默认升级为清晰可读的竖排层级流动树（100% 字号与单指上下滑浏览），底部悬浮条支持一键切换竖排与横图，同时优化低缩放比下的粒子通道宽度

## v3.20.38 (2026-12-31)

- 拓扑页支持鼠标悬停画布直接滚动滚轮围绕指针平滑放大缩小，无需按住 Ctrl 键

## v3.20.37 (2026-12-31)

- 修复拓扑图高流量主干占满粒子池导致「在线终端」及下方各 Wi-Fi 分支和设备无粒子效果的问题

## v3.20.36 (2026-12-31)

- 修复手机端拓扑主网关速率停更，实现全端拓扑主网关、局域网设备与跨站隧道 5 秒同频刷新（远程模式 15 秒轻量刷新）
- 修复自动轮询状态与延迟滞后一拍的问题，探测完成后自动跟进落地最新结果

## v3.20.35 (2026-12-31)

- 优化拓扑图站点与在线终端胶囊视觉，文字与图标居中对齐并升级柔和浅彩徽章质感

## v3.20.34 (2026-12-31)

- 提升拓扑图中高流量链路的粒子颗粒密度与均匀度，大流量更绵密流畅、小流量仍保持稀疏对比

## v3.20.33 (2026-12-31)

- **首页「在线终端」与「终端」页实现同源数据与双向深度联动（`html/js/portal-porcelain.js`、`html/js/portal-clients.js`、`html/css/clients-view.css`、`html/css/porcelain-os.css`、`html/app.js`）**：
  - **100% 单一数据源与口径对齐**：当路由器 `/api/clients` 可用时，首页「在线终端」直接镜像「终端」页全部可见客户端（含 `ImmortalWrt`、`飞牛OECT`、`亚瑟openwrt`、`打印机` 等实拍图设备，不再剔除核心设备或混入旧版离线静态项），在线/总数统计、自定义别名、硬件图标、累计/实时流量排序与「终端」页严格 1:1 一致；未接入路由器时平滑降级回旧版 presence。
  - **一键跳转 + 行级定位高亮**：点击首页任意终端瓷片直接切换至「终端」页，自动解除冲突筛选/搜索、平滑滚动定位至该终端对应行并触发蓝色高亮提示脉冲（跨 5s 刷新不闪烁消失）；点击「查看全部 (N)」直达「终端」页全量视图、点击「N / N 在线」计数直达「在线」筛选、次级按钮「展开 / 收起」支持在首页原地预览全量图标。
  - **跨页签双向 0ms 同步**：修复在「终端」页重命名或隐藏/恢复终端时因首页处于非激活态导致事件被丢弃的缺陷，切回首页即刻同步最新名称、可见性与计数。

## v3.20.32 (2026-12-31)

- **修复 PC 端拓扑图无框分支设备（如 `Dell 3681` Portal 节点）右侧出线留白断层（`html/js/portal-topology.js`）**：
  - 根因：无框 `device` 节点此前统一按固定宽度 `240px` 计算右侧出线锚点 `anchorRightX`，当节点实际文字与速率仅宽约 `190px` 时，节点文字右侧与通往远端站点（`金叶小区` / `5G-WiFi`）的曲线/粒子起点之间会出现约 `40–48px` 的悬空留白。
  - 改进：新增基于真实字体度量的预布局紧贴宽度计算（`measureTopoTextPx` + `fitBranchingDeviceWidths`）与渲染/实时速率刷新后的 DOM 实宽校准（`syncFramelessOutgoingAnchors`），自动将分支设备右侧锚点、悬停选中框、SVG 出线贝塞尔曲线、链路胶囊位置及 Canvas 粒子流起点精准贴齐至文字/速率右侧 `10px` 处（与左侧图标入线间距对称），同时不截断长速率文案、不影响叶子设备留白。

## v3.20.31 (2026-12-30)

- **小米主路由 WAN 实时流量精度、去重与开屏连续波形全面优化（`portal/internet.py`、`portal/activity_history.py`、`html/js/portal-porcelain.js`）**：
  - **提升采样精度至 `1 Kbps`（`0.001 Mbps`）**：后端小米 WAN / 本机网卡速率、持久化恢复序列与前端 Porcelain 镜像柱状图重采样全链路从 2 位小数（`10 Kbps` 粗步进）升级为 3 位小数（`1 Kbps` 细腻刻度），彻底告别低流量下永远整十跳动（`70 / 100 / 120 Kbps`）的失真感。
  - **小米 5 秒内部缓存同快照去重与 HWNAT 字节交叉校正**：识别小米固件 `trafficd` 约 5 秒刷新一次的缓存周期，窗口内重复吐出的同字节/同速率快照不再重复写入平坦假柱，超过 6 秒真实静默仍自然推进时间轴；当硬件转发加速导致 `downspeed/upspeed` 报 0 但累计字节真实增长时，自动以安全时间窗字节差分兜底救回真实速率。
  - **零新增线程的低功耗后台连续波形缓存**：复用既有 `ActivitySampler` 线程在无人看屏时每 30 秒执行一次局域网本地 `sample_traffic_if_idle()`（前台活跃轮询期间自动跳过、零跨站 Tailscale 唤醒），将近期序列容量提升至 360 点（完整覆盖 30 分钟）并在后台窗口内以字节均值捕获已完成突发流量，打开首页即见完整连续的近 30 分钟波形。

## v3.20.30 (2026-12-30)

- **设备异常提示升级为可忽略的顶部浮层小横幅弹窗（`html/index.html`、`html/app.js`、`html/app.css`、`html/css/porcelain-os.css`）**：
  - 将原先嵌在首页正文中、占用整块高度并顶下首屏卡片的 `#homeAnomBar` 移出文档流，升级为悬浮于顶栏正下方的轻盈磨砂小横幅弹窗（手机端与桌面端均居中对齐、零页面重排零滚动跳动，切换至「终端 / 链路 / 分流 / 设置」页签自动避让不遮挡）。
  - 单台异常时直接展示设备名、`异常` 徽章与「站点 · 状态 · 诚实持续时长」（点主体直达设备详情抽屉）；多台异常或波动时保持单行紧凑折叠，点击主体可展开浮层内清单（点空白处或 `Esc` 自动收起），右侧提供快捷「拓扑 / 同步」与「忽略」按钮。
  - 新增按设备维度持久化的「忽略」记忆（`homelab_anom_dismissed_v1`）：点击「忽略」后该异常不再于顶部弹出（跨轮询刷新、重试状态切换、切页及重开页面均持续静默，同时首页异常模块与设备列表仍诚实展示实时状态）；仅当该设备真正探测恢复正常后再发生全新故障，或出现其他未被忽略的新异常设备时，才会重新弹出提醒。

## v3.20.29 (2026-12-30)

- **手机端「响应趋势」元数据统计条 UI 精修（`html/app.js`、`html/app.css`、`html/css/porcelain-os.css`）**：
  - 将原本受父容器 `.mono` 影响呈现生硬等宽字体且在行尾悬空残留 `·`、拆行拥挤的长文案（`15m · 10 样本 · TCP均值 44ms / HTTP均值 32ms · 上限 60ms（峰值 337ms）`），升级为全站统一无衬线等宽数字（`var(--font-sans)` + `tabular-nums`）的 3 枚轻盈柔灰微胶囊（`15m · 10样本` / `均值 44 / 32ms` / 峰值突增时淡琥珀 `峰值 337ms`，完整刻度上限仍保留在 `title` 提示中），常规 iPhone 宽度单行落齐、零悬空圆点、深浅双主题和谐适配。

## v3.20.28 (2026-12-30)

- **深度根治手机端首页滚至下方自动回跳的 6 项底层成因（`html/app.js`、`html/js/portal-porcelain.js`、`html/js/portal-rack.js`、`html/js/portal-infra.js`、`html/js/portal-qb-monitor.js`）**：
  1. **消除 `applyHomeLayout()` 无条件摘除/重插整页 DOM**：新增 `reorderChildrenIfNeeded()`，当首页模块与概览卡片已在正确顺序时保持零 DOM 变动，彻底杜绝滚至底部触发 `renderOverview()` → `applyHomeLayout()` 把整页模块逐个 `appendChild` 拆装引发的 iOS Safari 强弹回跳与 `IntersectionObserver` 循环触发。
  2. **修复 `flushDirtyViews()` 滚动防抖失效并移除反向回拉**：修复 `refreshActiveViews()` 恒带 `drawer: true` 导致未开抽屉时滚动顺延永远跳过的缺陷（改为 `Boolean(_dirtyViews.drawer && selectedDeviceId)`），补充 `touchmove` 监听并将滚屏冷静期扩展至 `600ms`；移除原先双向 `Math.abs(scrollY - prevScrollY) > 6` 把正在向下滑的页面强行拉回 `prevScrollY` 的回弹逻辑，仅保留单向防向上塌缩守护。
  3. **屏蔽 iOS Safari 下滑隐藏地址栏触发的纯高度 `window.resize` 重绘风暴**：在 `resize` 回调中比对 `window.innerWidth` 变化，移动端宽度不变（`< 2px`）时直接跳过，避免刚一下滑就被 150ms 后的地址栏高度变动强行重建互联网/终端/趋势 DOM。
  4. **统一收口所有滚屏期绕过队列的观察器与异步轮询**：将 `inetViewObs`、`ovViewObs`、`fetchInternetSnapshot`、`fetchInternetTraffic`、`renderProxyEgress`、`fetchActivityHeatmap` 以及 `portal-infra.js` / `portal-qb-monitor.js` 后台定时刷新全部纳入 `isMobileHomeScrolling()` 滚屏顺延调度。
  5. **清零首页剩余全部 `.textContent = ""` 高度塌缩**：全面将设备列表、物理接线机柜、互联网出口/IP/测速/站点切换、客户端出口与一致性栏、活跃热力图、概览 KPI/环图图例、Porcelain 英雄卡/吞吐空态/时光机 4 格/测速历史升级为离屏 `DocumentFragment` 原子 `replaceChildren()` 替换。

## v3.20.27 (2026-12-30)

- **手机端三处卡片头部与站点筛选栏精细 UI 修复（`html/css/porcelain-os.css`、`html/css/health-audit.css`、`html/js/portal-health-audit.js`、`html/app.css`、`html/app.js`）**：
  1. **基础设施主机卡头部重排（如 `Dell 3681`）**：修复 `#view-devices` 高权重选择器暗中压小标题的问题，将主机名提升至 `16px/650`、左侧图标升级至 `36×36px` 并与双行标题垂直居中对齐；隐藏副标题站点冗余第二颗彩点并收敛配色，彻底告别 `● 在线 · ● 嘉森小区 · 服务器` 的双圆点杂乱撞色；同步补齐首页概览/耗时/KPI 规则的 `#view-devices` 权重以确保字阶全面生效。
  2. **彻底修复「设备」下方站点筛选胶囊上半截被裁切**：移除 `.site-tab::before` 造成垂直溢出的负 `inset: -5px 0`，并为 `#allDevicesSection .site-tabs` 清除引发 iOS WebKit 裁切错位的 `-webkit-overflow-scrolling: touch` 与 `-webkit-mask-image`，补充上下缓冲留白、`touch-action: pan-x`、`overscroll-behavior-y: none` 与 `scrollTop` 归零守卫，确保「全部 / 嘉森小区 / 金叶小区 / 5G-WiFi」胶囊全高完整无裁切。
  3. **「全链路体检」移动端卡片头部升级清爽双行网格**：由单行 5 项硬挤升级为双行有序布局——首行「全链路体检」左对齐、柔蓝「↻ 检测」胶囊（同款 `+ 添加` 风格）右对齐；次行恢复柔和色彩状态胶囊（如 `● 92分 · 完美`，与主机卡 `● TS 正常` 同系）左对齐、「详情 / 趋势」次级链接右对齐，留白舒展、主次分明且桌面端保持原貌。

## v3.20.26 (2026-12-30)

- **手机端首页间距均分、字阶严格统一、下滑防回跳与「代理分流」子标签自动跳转（`html/css/porcelain-os.css`、`html/css/health-audit.css`、`html/css/qb-monitor.css`、`html/css/proxy-routing.css`、`html/app.css`、`html/app.js`、`html/js/portal-porcelain.js`、`html/js/portal-qb-monitor.js`、`html/js/portal-infra.js`、`html/js/portal-proxy-routing.js`）**：
  1. **像素级均分手机端首页全部模块间隙（统一 `12px`）**：清零 `#homeOverviewSection` 残留的 `24px + 18px` 顶部间隔与横线（原 `54px` 断层）、清零 `#homeMidBento > #infraSection` 残留的 `18px` 底距（原 `30px`）、清零 `#devicesHost .site-group-pair` 内 `14px + 12px` 叠加间隙（原 `26px`）及空槽占位 `#netMobInetSlot:empty`，确保首页自顶到底相邻模块缝隙完全均分。
  2. **严格统一全首页 5 级单调字号体系**：按大标题 `17px/700` → 次级标题 `15px/650` → 正文/设备名/事件与蓝字操作 `14px/500-600` → 副标题/计数/键名/筛选器 `13px/450-500` → IP/延迟/时间/徽标 `12px/450-500`（Hero 关键数字统一 `20px/650`）贯通首页全部卡片，并顺手修正 `qb-monitor.css` 移动端 `.qb-kpi-card` 拼写错位为真实 `.qb-kpi-tile`。
  3. **根治手机端首页向下滑动偶发自动前跳**：为 `#view-devices.active` 与 `#homeOverviewSection` 启用 `overflow-anchor: none`；在 `app.js` 新增被动滚动/触摸状态守卫（手指滑动或惯性滚屏期间自动顺延非抽屉后台重绘 `300ms` 并守护 `window.scrollY` 防突跳）；全面将首页周期渲染器（异常条 / 站点标签 / 概览上下文 / 异常设备 / 响应趋势 / 耗时柱 / 互联网靶标 / Tailscale / 活跃终端带 / 网络时光机 / qB / 基础设施）由先 `.textContent = ""` 塌缩高度升级为签名跳过 + 离屏 `DocumentFragment` 原子 `replaceChildren()` 替换。
  4. **「代理分流」点击子标签自动平滑跳转对应区域**：点击 `全球流向` / `分流策略` / `实时连接` 后自动计算顶栏与子栏高度偏移并平滑滚动定位到对应主画布内容（兼顾 `data-motion="off"` / `prefers-reduced-motion` 及 650ms 跳转期防快速回包打断），同步将手机端 `.pr-subbar` 升级为磨砂吸顶子导航栏方便随时切换。

## v3.20.25 (2026-12-29)

- **手机端三项实机体验与视觉缺陷专项修复（`html/js/portal-topology.js`、`html/js/portal-porcelain.js`、`html/css/porcelain-os.css`、`html/app.css`、`html/app.js`）**：
  1. **修复手机端「链路」拓扑图文字截断、缩不小看全图与底栏遮挡控制条**：将最小缩放 `MIN_ZOOM` 下调至 `20%`、自适应缩放 `MIN_FIT_SCALE` 下调至 `22%` 并解除 `52%` 人为下限，4–5 层完整拓扑树一键完整落屏零裁切；实测顶部位置与底部悬浮 Dock 顶边自动计算画布高度，彻底解放被 Dock 遮挡的底部悬浮缩放条；放开纯净全屏拓扑画布单指自由拖拽；同步拓宽移动端节点宽度（主网关 `214px`、设备 `214px`、站点胶囊 `190px`）并升级 4 段非对称列距（`88 / 52 / 108 / 52 px`），彻底消除 `Portal · 5G Wi-Fi`、`CHB_NAS · 192.168.2.0/24` 截断与 `Dell 3681` 速率撞上 `链路待确认` 标签。
  2. **统一手机端首页全部模块间距并根治红字截断与排版拥挤**：将 `#homeNetBento`、`#homeOverviewSection` 与 `#view-devices` 统一为等距 `12px` Flex 纵向节奏并清零不均残余外边距，确保「网络信息 / 异常设备 / 网络时光机 / 响应趋势」等相邻卡片间隙像素级相等；「异常设备」升级为防裁切 2 行列表，彻底解决红色 `连接超时 · TCP 建连超时` 右侧被截断成 `TCP 建连超`；「网络时光机」改用全宽柔和分段栏与 2 行完整事件排版（事件文案零省略号截断），并同步柔化「响应趋势」分段器、图例胶囊与顶部「异常优先」提示卡。
  3. **根治每次新进入首页「网络活动」蓝绿柱状图瞬间满屏满格**：`renderMirroredThroughput` 新增 `buildThroughputBars` 与 `computeThroughputCeiling`，初入页面仅有少数新采样点时改由右侧 `现在` 向左自然流式生长（左侧待采集槽位显示极淡基线、不再把 1 个样本硬克隆铺满全宽），并将纵轴底噪上限从过小的 `0.08 / 0.15 Mbps` 校准至 `1.0 / 2.0 Mbps`（高流量自动动态拉升），让 `50 / 100 Kbps` 空闲底噪呈现克制自然的低起伏波形，不再满格刺眼。

## v3.20.24 (2026-12-29)

- **手机端首页全模块视觉统一重塑（严格对齐首屏 iOS 26 Porcelain OS 设计规范，`html/css/porcelain-os.css`、`html/css/health-audit.css`、`html/css/qb-monitor.css`）**：
  1. **设备区域**：统一为 `20px` 圆角纯白悬浮站点卡片，将站点标题（`16.5px / 700`）、在线统计（`13px` 柔灰）与无边框软胶囊链路标融入卡片头部；收细设备名至 `14.5px / 600`、IP 改无衬线等宽数字 `12.5px`、插件胶囊与「+ 添加」按钮升级为无边框浅蓝柔和胶囊，搜索框同步悬浮圆角并保持 `16px` 防 iOS 缩放。
  2. **基础设施、全链路体检与物理接线**：统一全卡片 `20px` 圆角、`18px` 舒展留白、`17px / 700` 标题与无框蓝色文字操作链接（`详情` / `编辑接线`）；「全链路体检」取消粗重实心蓝按钮，升级为与「一键测速」一致的 `#F1F3F7` 无框蓝字软胶囊，分数标去框内联；「物理接线」去除双层白框嵌套，机柜改轻灰 `#F4F5F8` 内层画布配无框分段切换条（同步统一 qBittorrent 卡片）。
  3. **网络概览（出口 / IP / Tailscale）与网络信息**：彻底消除「网络概览 + 互联网 + IP/出口」三层重复堆叠标题与重复按钮，收敛为单张 `20px` 纯白悬浮卡片内置 iOS 分段切换条；左右双出口卡片改为无边框柔灰 `#F4F5F8` 瓷片配纯白柔和 `更多详情 ›` 蓝字按钮；「网络信息」等底部概览卡全面统一无横线 `17px / 700` 标题与 `13.5px` 细分隔列表，深浅双主题完整适配且桌面端零影响。

## v3.20.23 (2026-12-29)

- **拓扑粒子精细颗粒度与高密度流量视觉分层精修（`html/js/portal-topo-particles.js`、`html/app.css`）**：
  1. **超细腻像素微粒 + 有机微粒簇（对标细沙质感）**：粒子尺寸收细至 `1.0–1.85px` 像素对齐微方点，引入零分配确定性 `GRAIN_S_LUT / GRAIN_N_LUT` 偏移表实现连贯微粒簇渲染——大流量按吞吐动态聚合成 `4–6` 颗细密微粒云顺着曲线流畅涌动，小流量与在线保活仅保留单颗稀疏细点。
  2. **大幅拉开快慢疏密与通道透明度梯度**：速度跨度拓宽至 `9 px/s`（保活）/ `14–26 px/s`（`<10 Kbps`）→ `145–225 px/s`（`10–500+ Mbps`），视觉微粒密度跨度超过 200 倍；同步引入 4 档浅蓝半透明通道浓度并柔化活跃中心线（`opacity: 0.16`），让高流量主干疾速密集、低流量支路稀松缓慢一眼分明。

## v3.20.22 (2026-12-29)

- **网络拓扑架构重塑、全量在线终端与高对比度动态粒子流（`html/js/portal-topology.js`、`html/js/portal-topo-particles.js`、`portal/tailscale.py`、`portal/clients.py`、`html/app.css`）**：
  1. **以本地主网关为全网源头（消除重复节点）**：服务端视图自动识别本地主网关（如 `小米 BE6500 Pro`）作为最左侧根节点并展示实时总 WAN 吞吐，向右分出「本地站点核心设备（`嘉森小区`）」与「在线终端」两条并行主干；Portal 主机（如 `Dell 3681`）不再在根节点与站点内重复出现，而是作为 `Tailscale 中枢` 向右真实延展出 `金叶小区` 与 `5G-WiFi` 异地站点。
  2. **取消前 10 台截断，按接入方式全量展示所有在线终端**：移除 `在线终端` 硬性 10 台上限，点击展开即按「有线 / 5G Wi-Fi / 2.4G Wi-Fi」分组全量呈现全部在线设备（各频段支持独立折叠）；后端 `portal/clients.py` 同步支持多网口二级路由器（如 `京东云 AX1800 Pro` 与主路由侧 `亚瑟openwrt`）自动关联去重与实时流量补齐。
  3. **全链路粒子流覆盖 + 6 数量级快慢疏密分级**：
     - 后端 `portal/tailscale.py` 新增各 Tailscale Peer 连续采样 `TxBytes / RxBytes` 真实差分速率（`txBps / rxBps`），为 `金叶小区`、`5G-WiFi` 等跨站隧道及远端节点解锁真实双向吞吐与粒子流。
     - `portal-topo-particles.js` 升级 6 数量级对数非线性速度/密度曲线（`1 Kbps` 约 `17 px/s · 1 颗/秒` 慢而稀疏 → `100+ Mbps` 约 `140–170 px/s · 45–60 颗/秒` 快而密集，通道宽 `10–24px`），传输量大小一眼分明；同时为在线但此刻 `0 B/s` 或无流量传感器的活跃链路增加极缓极稀疏的保活微粒（不伪造速率数字，离线/超时/未确认链路严格静止）。

## v3.20.21 (2026-12-29)

- **链路拓扑细节精修（`html/js/portal-topology.js`、`html/app.css`）**：
  1. **展开/合并圆钮（`+ / −`）像素级绝对居中**：将 `.topo-hpill-toggle` 由系统字体字符升级为 `12×12` 居中原生 SVG 矢量线条（消除跨平台字体基线偏下问题），无论浅/深色或任意缩放比例均严格正中。
  2. **设备节点图标去底纹、去边框**：移除设备节点（含 Portal 主机实拍图）外层的浅灰底纹与细边框（`.topo-svg-hw-pad` 透明化），并略放大实拍图占比配柔和立体投影，呈现纯净无框的硬件悬空质感。

## v3.20.20 (2026-12-29)

- **PC 窗口缩放响应式 UI 专项修复与「分流」侧栏分隔线全站统一**（`html/app.css`、`html/js/portal-topology.js`、`html/js/portal-rack.js`、`html/css/rack-wiring.css`、`html/css/porcelain-os.css`、`html/css/proxy-routing.css`）：
  1. **修复首页并排站点分组（如 `金叶小区` + `5G-WiFi`）在宽屏/缩放下卡片被压成竖条**：将 `#devicesHost .site-group-pair` 容器查询规则移至全部宽屏 `#devicesHost .card-grid` 断点之后并补全 `#devicesHost` 特异度，确保并排站点严格按 `1/2/3` 列满宽排布，彻底消除右侧空列与卡片挤扁。
  2. **修复「链路」拓扑图 Portal 选中框裁切文字、分支胶囊出线间隙与缩放适配**：为 `.topo-hnode.is-hw` 卡片/悬停/选中样式排除 `.is-text-only`，改由原生 SVG `.topo-svg-hw-bg` 完整包裹图标与文字；对齐 `.topo-hpill` 宽度消除 `-` 按钮右侧出线悬空；选中根节点完整高亮子树不再将下属设备全列置灰；`handleResize()` 放开 PC 垂直调窗重适配。
  3. **修复「物理接线」机柜标签压端口与调窄浏览器横向裁切**：提升行距至 `32px` 并在标签打分器中强制避让全部网口区与设备卡范围，彻底消除 `IPTV` 标签覆盖 `LAN2` 端口文字；将 `.rack-grid` 切换为 `@container rack-body (min-width: 980px)` 并与 JS `hostW >= 980` 严格同步，PC 调窄浏览器自动切单列零裁切。
  4. **统一「分流」页左侧两条竖向分隔线与全站一致**：Porcelain 皮肤全 5 页统一 `.rail-items` 单一 `var(--border-subtle)` 右分隔线（消除 `tab-proxy` 双边线/深浅不一）；桌面端将分流侧栏竖线移至 `.pr-canvas` 左侧通栏贯穿整页高度，彻底解决滚动时竖线在 `应用流量` 下方中断的问题。

## v3.20.19 (2026-12-29)

- **「代理分流」地区归因精准度修复与非代理出站口径统一**（`portal/proxy_routing.py`、`tests/test_proxy_routing.py`）：
  1. **移出海外部署的中文字幕站误归因**：将 `.subhd.tv`、`.zimuku.org`、`.zimuku.pw`、`.assrt.net`、`.a4k.net` 从国内域名表 `_CN_DOMAIN_HINTS` 移出，改为按真实目标 IP GeoIP 或节点出口国家归因，不再在「🇨🇳 中国 · 代理」下误报正常刮削流量，让「中国 · 代理」严格聚焦真实国内漏分流排查；同步扩展 `_heal_day_regions_locked()` 自动迁移历史缓存中既有误归入 `CN` 的字幕站代理字节数。
  2. **内置伪出站口径收口**：`_resolve_chain_locked()` 将 Mihomo 内置 `PASS` / `PASS-RULE` / `DNS` 非代理出站统一归入直连口径，避免内部放行或 DNS 流量被误计入代理流量。

## v3.20.18 (2026-12-29)

- **三轮全栈对抗审计 P1/P2 全面收口（后端容灾与并发安全、Service Worker、前端 JS 稳健性与全站 7 份样式 WCAG AA / 容器查询精修）**：
  - **后端与运维脚本（12 项）**：
    1. **双栈 IPv6/IPv4 交错容灾**：`portal/security.py` (`_build_connect_candidates`) 与 `portal/probe.py` (`probe_single_target`) 按地址族交替排序（`v6, v4, v6, v4...`），杜绝 3+ 条黑洞 AAAA 记录饿死 IPv4 故障转移。
    2. **代理分流采集器高可靠加固（`portal/proxy_routing.py`）**：`/proxies` 限额扩容至 `4 MiB`，解析成功主动恢复 `_last_connected = True`、非法/截断响应诚实返回 `False` + `proxies_parse_error` 杜绝死循环；`get_strategies()` 改为先拉 `/proxies` 再按连通态条件拉取，控制器离线快速失败不再雪崩超时；GeoIP 批量查询传输失败不再用空值污染 24H 负缓存；补齐 `_io_lock` + 单调 `_flush_seq` / `_saved_seq`（同步应用至 `portal/qb_monitor.py`）杜绝并发落盘覆写。
    3. **探测、采样、更新与边界加固**：`ProbeEngine.update_config()` / `invalidate()` 立即清零离线退避 `nextDueMono`；`ActivitySampler._loop()` 前置 `_wake_ev.clear()` 并二次检查 `_stop_ev` 杜绝吞没关机/改配唤醒；`PortalUpdater.get_status()` 按时间戳与 300s 交接窗防止残留 `update_pending.json` 永久遮蔽更新的权威完成态；`InfrastructureMonitor.test_node()` 仅在连接五元组与已存节点一致时写入缓存；`proxy_egress.py` / `storage.py` 补全非字符串类型守卫、SOCKS5 凭据 `unquote()` 与 `controllerSecret` 控制字符清洗；`MiWiFiTrafficClient` 严格执行私网白名单与禁重定向；`server.py` `_get_ip_name_map()` 遍历 `ips` 并优先保留终端别名；`scripts/remote-agent.py` 隔离宿主机代理并设 5s Socket 超时；`install.sh` 升级保留用户自定义 `docker-compose.yml` 并将 `UPDATE_STATE_DIR` 纳入 `managed_keys`。
  - **Service Worker 与 8 个前端 JS 模块稳健化**：
    1. **`html/sw.js`**：图片请求遇 `>=500` 或断网异常时以 `{ ignoreSearch: true }` 命中已缓存版本化图标，安装期跳过已存在版本化媒体避免升级重复下载。
    2. **`html/app.js`**：qB 跳转改为 `resolveServiceLaunchUrl()` + `isSafeHttpUrl()` 校验；`abortReadChannels()` 同步清理带参数后缀的并发读 Promise；测速轮询超时/失败自动解锁按钮状态；首页刷新补齐 `healthAuditModule.fetchState(false)`；Porcelain 时光机补传 `devices`；布局弹窗重新开启隐藏模块时按需立即拉取数据；完整收口只读模式（暴露 `window.isPortalReadOnly` 并隐藏/拦截终端管理与检测目标编辑）；`startWebUpgrade()` 失败恢复检查按钮与标题文案；客户端出口检测切后台/断网即时跳出；抽屉手势改 `{ passive: false }` 并在编程关闭时复位 `transform`。
    3. **子模块收口**：体检模块断网中断后切回前台/重连自动续轮询或同步终态；拓扑诊断切回前台自动续轮询并在轮询上限时刷新详情；链路历史支持筛选防丢排队、快照查看补齐单调序号并修正 `tailscale.available === false` 字段；Porcelain 终端弹窗改用标准焦点陷阱并隐藏只读按钮；终端页搜索/筛选/排序自动退出重命名防焦点劫持且只读隐藏改名/隐藏按钮；qB 强制刷新回退缓存后不再误盖口令提示 Toast。
  - **全站 7 份 CSS 对比度、容器查询与交互精修**：
    1. **容器查询与移动端防缩放/零溢出**：`app.css` 将 `.site-group-pair` 由视口断点升级为 `#devicesHost` `@container` 断点（`820 / 1020 / 1220 / 1260px`），彻底解决 1280px 笔记本卡片被压窄；`.field-grid` 在 `<640px` 自动退化为单列；终端页/代理模式/活跃度/筛选/设置全部移动端原生 `<select>` 与操作按钮统一至 `16px / 36px` 杜绝 iOS Safari 自动放大，并补齐终端工具栏换行。
    2. **WCAG AA 对比度与视觉一致**：提升 Porcelain 深色 `--text-muted` 至 `#8E95A2`、Classic 浅色 `--text-muted` 至 `#5F6D80`，深色 `.btn-primary` 统一为 `#2563EB`（5.17:1），加深浅色绿/琥珀语义墨水与深色过时态/在线胶囊对比度；修复 Porcelain 深色移动顶栏多余底边线、补齐 `#pinnedHost .u-card` 与 `.pin-chip.selected` / `.mob-dev-row.selected` 视觉态、统一 Porcelain 移动端 `20px` 圆角与暗色无投影规范；机柜 SVG 悬停/选中改用 `color-mix()` 不透明底色防遮挡背线；补全 `prefers-reduced-motion` / `data-motion="off"` 悬停禁止、键盘焦点环、`.col-popover` 相对定位与经典横屏 `--mobile-header-height: 40px`。

## v3.20.17 (2026-12-29)

- **三轮全栈对抗审计 P0 紧急修复发布（8 项阻断级回归、死锁、层叠与安全缺陷清零）**（`html/app.js`、`html/js/portal-proxy-routing.js`、`html/app.css`、`html/css/porcelain-os.css`、`html/css/rack-wiring.css`、`scripts/docker-host-updater.sh`）：
  - **修复 3 项 `v3.20.15–v3.20.16` 严重回归**：
    1. **修复移动端 `.toast` 被纵向拉满全屏（~650px 竖柱）**：移除 `porcelain-os.css` 中覆盖 `bottom: auto` 却未重置 `top` 的冲突规则，恢复安全无遮挡的 M-10 顶栏下方轻量胶囊提示。
    2. **修复深色模式手机端液态玻璃悬浮 Dock 被 `app.css` 蓝灰底色覆写**：将 `app.css` 的 `.mobile-tabbar` 磨砂回退包裹于 `:where(...)` 并恢复 Porcelain 深色选择器，完整保留多边镜面折射与悬浮投影。
    3. **修复 `portal-proxy-routing.js` 的 `fetchOverview()` 与 `fetchConnections()` 失败分支误污染 `state.strategies`**：三路 fetcher 各自独立写入自身错误态并立即刷新 UI，不再将流向/连接页永久卡在加载中。
  - **修复 5 项深层阻断级缺陷**：
    1. **修复 `loadScriptOnce()` 离线/503 失败后残留 `<script>` 节点导致懒加载页签永久死锁**：失败时立即移除 DOM 中的失效 `<script>` 标签，恢复网络后点击「链路 / 代理分流 / 更新日志」可正常重试加载。
    2. **修复全屏拓扑（`z-index: 260`）遮挡编辑/删除确认弹窗与全部 Toast**：将 `.toast` 提升至 `z-index: 320`，全屏态下 `.modal-mask` / `#conflictModal` / `#confirmModal` 提升至 `270–278`。
    3. **修复横屏手机悬浮 Dock 按钮高度溢出（`48px > 44px`）与缺少安全区底距**：补齐 `.mob-tab { height: 36px; }` 及 `bottom: max(6px, env(safe-area-inset-bottom, 0px))`。
    4. **修复手机端「编辑接线」弹窗（`#rackWiringModal`）关闭按钮不可点与圆角错位**：完整纳入 `html.modal-sheet-mode` 底部抽屉规范并恢复标题栏与底栏交互。
    5. **加固宿主机 Docker 升级器（`scripts/docker-host-updater.sh`）**：升级为真正跨独立提供商（jsDelivr 折叠为 1 票 + `gh-proxy` / `ghfast` / `statically`）100% 一致性仲裁（出现分歧立即中止），校验核心文件清单与路径防穿越，补充发布目录 `chmod -R a+rX` 与异常中止 `EXIT` 清理防卡死。

## v3.20.16 (2026-12-29)

- **二轮全栈对抗审计 P1/P2 全面收口（后端并发与低功耗、Service Worker 离线健壮性、全前端逻辑与 8 份样式精修）**：
  - **后端并发安全、低功耗与边界加固（11 项）**：
    1. **`activity_history.py` 低功耗与多地址修正**：使用真实 `ALLOWED_URL_KEYS`，非远程模式严格过滤一切 Tailscale 地址及多站点未设 `local_site` 跨站设备，多地址回退保留 `tcpOk=True` 最佳观测结果；与 `link_history.py` 同步补齐单调 `_flush_seq` / `_saved_seq` 防止并发落盘乱序覆写。
    2. **`clients.py` 写保护与并发等待**：新增单调 `_meta_gen` 阻止在途 SWR 覆写并发别名/隐藏操作，用 deadline 循环修复条件变量虚假唤醒，并以 `_safe_int()` 消除非法固件字段强转崩溃。
    3. **`internet.py` 小米路由登录单飞化**：`MiWiFiTrafficClient` 新增 `_login_lock` 与 `_refresh_stok()`，并发 401 复用单次刷新后的 `stok` 消除登录风暴。
    4. **`proxy_routing.py` / `probe.py` / `tailscale.py` / `notify.py` / `rack_wiring.py` / `server.py` / `install.sh`**：GeoIP 后台线程补全 `try/finally` 与启动异常解锁；`policy_blocked` 接入 60s 退避生效；`tailscale ping` 正常退出先 `wait(0.3s)` 且仅在 worker `finally` 关闭 stdout 管道避免竞态异常；通知队列满时不误记冷却；机柜修订号拒绝布尔值；JSON 解析禁用非标准 `NaN/Infinity`、`POST /api/tailscale/ping` 完整处理 `error` 分支返回 `500`；`install.sh` 注入 `UPDATE_STATE_DIR` 并以 `0640` 原子创建 `portal.env`。
  - **Service Worker 与 11 个前端 JS 模块稳健化**：
    1. **`sw.js`**：JS/CSS 资源包网络超时提至 8s（`INSTALL_CORE_TIMEOUT_MS`），带 `?v=` 图标离线自动回退无参缓存并清理旧版同路径键，移除无用 `LAZY_ASSETS` 与不可达死分支。
    2. **`app.js`**：完善只读模式守卫（隐藏 PC/手机添加与排序按钮并拦截弹窗/右键置顶/手机排序）、清理死引用 `#topAddBtn`、首页搜索进入排序自动清空且搜索时自动展开折叠站点并阻止 `Escape` 冒泡、`runContextAwareRefresh` 补齐单调序号与离页清除拓扑旋转态、手机列表行/常用紧凑胶囊保留 `.selected`、抽屉手势中止同步清理 `transition`、右键菜单防负坐标裁切、`pagehide` 销毁机柜模块、`makeSvg` 校验 `parsererror`。
    3. **子模块全面加固**：体检模块限制超时与 3 次连续失败并支持联网续轮询；代理分流优先区分只读与口令错误、策略页首拉失败展示错误态并删冗余过滤；物理机柜区分只读 403/网络异常、折叠跳过 SVG 重绘、切换端口模板自动清理悬空连线；拓扑诊断限制 3 次轮询失败；基础设施区分加载/空态并在 `cleanup()` 断开观察器；qBittorrent `finally` 恢复轮询并排队执行手动强刷；Porcelain 侧栏跨页跳转先切回首页并跳过隐藏页活跃条重绘；终端页 IP 排序改无符号 32 位；抽屉按钮实时取最新设备对象；动效 `initBlurReveal` 按帧去重。
  - **全站 8 份 CSS 暗色统一、焦点可达性与移动端精修**：
    1. **`porcelain-os.css`**：补全 `--rail-bg / --bg-elevated / --panel-translucent / --topo-bg / --topo-group-border` 令牌并同步覆盖根画布；消除移动端首页 3 卡片双重底边距，纳入 `.qb-section` 统一 `20px` 移动端圆角并给折叠基础设施标题补齐卡片外框；移动端 Toast 上移避开底部悬浮 Dock；补全 `data-motion="off"` 与 `prefers-reduced-motion` 按压守卫；统一 Porcelain 搜索框与扁平主按钮/侧栏激活态。
    2. **`app.css` / `device-studio.css` / `crafted-motion.css` / `rack-wiring.css` / `proxy-routing.css` / `clients-view.css` / `qb-monitor.css`**：用 `var(--surface-3)` 替代深色硬编码蓝黑底色；移动端设置搜索框/下拉升至 `16px`、基础设施按钮升至 `34px`；补全首页搜索/分流搜索/终端重命名/拓扑浮钮/活跃下拉的键盘焦点环；修复深色 Toast 动作按钮对比度、`ico-cyan` 配色、`.btn-xs` 28px 高度、机柜已连端口悬停/选中层级与浅色光脉冲可见度、暗色隐藏/恢复按钮对比度及动效关闭守卫。

## v3.20.15 (2026-12-29)

- **二轮全栈对抗审计 P0 紧急修复发布（14 项高危崩溃、安全、帧同步与布局错位清零）**（`portal/internet.py`、`portal/server.py`、`portal/proxy_egress.py`、`portal/updater.py`、`portal/security.py`、`portal/storage.py`、`scripts/docker-host-updater.sh`、`html/app.js`、`html/js/portal-clients.js`、`html/index.html`、`html/app.css`、`html/css/clients-view.css`、`html/css/porcelain-os.css`）：
  - **前端阻断级崩溃与状态修复（4 项）**：
    1. **修复离开「代理分流」页签触发 `ReferenceError: e is not defined`**：移除 `switchTab()` 中误注入的 `!e.persisted &&` 守卫（保留 `pagehide` 中正确的 BFCache 守卫），切出分流页彻底恢复顺滑。
    2. **修复异常快捷跳转 `focus="diag"` 触发 `ReferenceError: openDrawer is not defined`**：修正为调用真实 `openDeviceDrawer(abnormalDev)`。
    3. **修复「终端」页激活时自杀初始请求**：`portal-clients.js` 的 `activate()` 调整为先 `stopPolling()` 再发起 `fetchClients().finally(() => scheduleNextClientsPoll())`，不再同步中止自己的首次拉取。
    4. **修复站点编辑器修改宽带运营商被旧 `ispCode` 锁死**：`saveSitesConfig()` 优先按编辑后的文本重新识别运营商并支持带宽套餐拆词，仅在文本未变动时保留原 `ispCode`。
  - **后端稳定性、安全边界与宿主机升级器加固（8 项）**：
    1. **修复小米主路由瞬断 `AttributeError` 500**：`sample_traffic()` 瞬断保活改为按真实 2 元素列表 `[rx, tx]` 求和，并新增线程安全的 `MiWiFiTrafficClient.get_label()` 替代错误属性访问 `.label`。
    2. **修复无 Origin/Referer POST 口令爆破绕过限流**：`_guard_write()` 对携带凭据或缺少 Origin/Referer 的写请求提前校验并记账防爆破限流（超限返回 `429`）。
    3. **修复无包体 POST 导致 HTTP/1.1 Keep-Alive 连接帧错位（`501`）**：新增 `_drain_request_body()` 排干小包体（超限或 `Transfer-Encoding` 自动关闭连接），全面覆盖测速、体检、qB 刷新、Ping 取消、Netcheck 与延迟测速路由。
    4. **修复 `sanitize_custom_egresses()` 重复超长 ID 死循环**：改用独立递增后缀序号，彻底消除 CPU 100% 挂死风险。
    5. **解耦 `GH_PROXY` 与 `PORTAL_UPDATE_PROXY` 防凭据泄露**：`PORTAL_UPDATE_PROXY` 仅作 `_fetch_text()` 转发代理且绝不暴露于 `/api/update/check`，同时对 `defaultProxy` 执行 `redact_url_userinfo()` 脱敏。
    6. **多头 `X-Forwarded-For` / `X-Forwarded-Proto` 严格取右端可信值**：支持 `headers.get_all()` 拼接全部同名头，从右向左校验可信代理链与协议。
    7. **阻止 `DeviceStore.try_heal_primary()` 覆写无备份损坏文件**：仅允许修复 `migration_write_failed` / `backup_writeback_failed`，严禁将 `corrupted_no_valid_backup` 覆写成空设备列表。
    8. **加固 `scripts/docker-host-updater.sh`**：自动探测 `DATA_DIR` 属组（回退 `10001`）、主循环子 Shell 保活 `set -e`、时间戳发布目录保护同版本重装回滚目标、`current.next` 原子切换、`curl --proto '=https' --tlsv1.2` 及非官方源 `SHA256SUMS` 至少 2 独立镜像一致仲裁。
  - **响应式排版与样式 P0 修复（3 项）**：
    1. **修复首页快捷搜索框挤压移动端站点标签与 `960–1280px` 桌面工具栏溢出**：移动端 `.filter-bar` 优雅双行换行（站点行 + 全宽搜索与显示钮行），桌面端工具栏自动收紧搜索框并允许优雅折行。
    2. **修复「终端」页窄容器表头与数据列错位**：为表头「接入上联」补齐 `.clients-col-uplink` 类，并将 `@media (max-width: 1080px)` 移至 `@container (max-width: 960px)` 之前避免覆盖 5 列窄容器布局。
    3. **修复深色模式手机横屏悬浮 Dock 未紧凑化**：对齐深色选择器权重，横屏下浅/深主题统一收敛至 `44px` 紧凑条。

## v3.20.14 (2026-12-28)

- **全栈 P2 细节打磨、首页快捷筛选与全 5 页签统一刷新体验**（`html/index.html`、`html/app.js`、`html/app.css`、`html/css/porcelain-os.css`）：
  - **首页设备工具栏新增零请求快捷搜索框**：在「全部设备」工具栏新增紧凑胶囊搜索框（支持按设备名称、备注、站点、IP/地址与关联插件名实时过滤，支持一键清空与 `Escape` 快捷清除，移动端锁定 `36px / 16px` 防 iOS 缩放），无匹配时展示清晰空态与一键「清除筛选」。
  - **全站中文文案收口**：统一左侧互联网侧栏标题与测速入口文案（`Internet` → `互联网`、`Internet Health` → `24H 连通健康`、`Speed Test` → `宽带测速`、`Run Now` → `一键测速`），与手机端体验完全一致。
  - **手机端 Porcelain 视觉细节精修**：
    1. 顶栏状态圆点光环（`#topbarSiteDot`）改为随真实网络态联动（在线绿 / TS 蓝 / 中继黄 / 异常红 / 未知灰），不再在断网异常态硬编码绿色光环；
    2. 解除手机端 `#infraSection` 外层白盒嵌套，让 `Dell 3681` 主机卡与 `全链路体检` 卡以统一 `18px` 圆角平行呈现于柔灰画布，彻底告别白盒套白盒。
  - **统一全部 5 个页签的手动刷新反馈**：首页手动刷新同步强制刷新 qBittorrent 状态；链路页刷新同步拉取终端速率与互联网流量并联动旋转拓扑刷新钮；终端、链路、分流、设置页刷新完成后均展示一致的轻量 Toast 反馈。

## v3.20.13 (2026-12-28)

- **全栈 P1 性能精度、深色主题统一、移动端触控与死代码/竞态专项优化**（`portal/internet.py`、`portal/proxy_egress.py`、`portal/updater.py`、`portal/qb_monitor.py`、`portal/health_audit.py`、`portal/infrastructure.py`、`portal/activity_history.py`、`portal/server.py`、`html/index.html`、`html/app.js`、`html/js/portal-health-audit.js`、`html/js/portal-clients.js`、`html/js/portal-porcelain.js`、`html/css/porcelain-os.css`、`html/css/health-audit.css`、`html/css/qb-monitor.css`、`html/css/proxy-routing.css`、`html/css/rack-wiring.css`、`html/css/clients-view.css`、`html/app.css`）：
  - **后端性能、精度与抗干扰加固**：
    1. **测速精度提升与快速停流**：按真实末字节接收时间计算传输窗口 `dt`（剔除线程 `join` 收尾耗时对 Mbps 的压低），并在胜出/结束时先 `shutdown(SHUT_RDWR)` 再 `close()` 立刻终止阻塞读流。
    2. **本地采集彻底免疫宿主机代理环境变量**：小米路由、qBittorrent、全链路体检宿主机 Agent 均显式挂载 `ProxyHandler({})`；体检 Agent 同步禁用 HTTP 3xx 跳转（防止 `Authorization: Bearer` 凭据随跳转外泄）；qB 离线新增 15 秒负缓存避免重复请求排队超时。
    3. **更新检测快唤醒与大订阅扩容**：`PortalUpdater` 接入 `/releases/latest` 防超 100 Tag 截断、支持 `PORTAL_UPDATE_PROXY`、首源命中即提前唤醒（仅等 `0.35s` 宽限，不再被阻断的 `raw.githubusercontent.com` 拖满 4 秒）；`proxy_egress` 控制器响应上限由 `256 KiB` 提至 `4 MiB`；基础设施节点修改主机/端口/模式后即时清空退避缓存；活跃度定时采样改用有界线程池并发探测并支持多地址回退；`server.py` 503 过载排水改为非阻塞 `recv`（零阻塞 accept 线程），且仅在变更 `activity_monitor` 时唤醒采样线程。
  - **前端零 `innerHTML`、交互顺滑与防竞态**：
    1. **彻底清零 `app.js` 最后 2 处 `innerHTML`**（改用 `DOMParser` + `createElementNS`）；打开/关闭设备详情抽屉改为原地切换 `.selected` 零全表重建；恢复 PC 首页「+ 添加设备」按钮；修复首页模块布局弹窗中引用已移除 `bookmarks` 的 `ReferenceError`；修复离线事件继续轮询、窗口微调反复重建设备树及异常跳转失效目标。
    2. **图表划动 `rAF` 合帧 + 模块防竞态**：首页响应趋势与 Porcelain 双向吞吐图改用 `requestAnimationFrame` 合帧并缓存矩形坐标消除布局抖动；「终端」页全面去 `setInterval` 改链式 `setTimeout`、接入远程低功耗降频与前后台/断网生命周期、写操作前中断在途拉取并加单调序号防旧包覆盖；「全链路体检」改用先挂载后测量宽度与 `replaceChildren()` 原子替换并加快照序号防回看乱序。
  - **全站深色石墨面板统一与移动端触控人体工学**：
    1. 在 Porcelain OS 深色模式统一覆写 `--panel` / `--panel-elevated` / `--bg-subtle` / `--infra-card-bg` / `--brand`，并让 `health-audit`、`qb-monitor`、`proxy-routing`、`rack-wiring` 全部继承统一表面令牌，彻底告别深色模式蓝灰/黑灰/纯黑三色混拼，同步修复深色一键测速按压浅色闪屏与横屏紧凑悬浮 Dock。
    2. 移除首页 `qb-monitor` / `rack-wiring` 多余底边距、超宽屏释放基础设施并排卡片宽度，并将移动端按钮（重命名/体检操作/分流图标/qB 跳转/拓扑浮条）与输入框全面提升至 `32–38px` + `16px` 防 iOS 缩放裁切。

## v3.20.12 (2026-12-28)

- **全栈 P0 深度体检与 16 项高危逻辑/安全/UI 缺陷清零**（`portal/security.py`、`portal/probe.py`、`portal/internet.py`、`portal/clients.py`、`portal/qb_monitor.py`、`portal/health_audit.py`、`portal/proxy_routing.py`、`portal/server.py`、`html/app.js`、`html/js/portal-porcelain.js`、`html/js/portal-proxy-routing.js`、`html/js/portal-health-audit.js`、`html/app.css`、`html/css/porcelain-os.css`、`html/css/clients-view.css`、`html/css/qb-monitor.css`、`html/css/health-audit.css`）：
  - **后端核心数据与安全修复（7 项）**：
    1. **双栈 IPv6→IPv4 自动故障转移**：`connect_validated_host()` 与 `probe.py` 在首地址（如容器无公网 IPv6 时返回的 AAAA 记录）建连失败后自动回退尝试所有已校验 IPv4 候选，彻底消除测速、网络质量与 HTTP 探活误超时。
    2. **小米主路由瞬断不再清空 24H WAN 统计**：`sample_traffic()` 在已配置小米路由短暂超时时保持 `stale` 缓存，不再误回退至本机 `local:{iface}` 触发 `traffic_24h.json` 归零；同步将 RX/TX 32-bit 计数器回绕拆分为独立判定，避免单方向回绕导致另一方向暴增。
    3. **修复「终端」页无法关联 Portal 设备图标与名称**：`_build_portal_device_index()` 修正为读取真实 `DeviceStore.get_snapshot()["devices"]` 及多地址 `urls` 字典（同时向后兼容测试桩）。
    4. **根治 qBittorrent 滚动归档重复计数**：新增 `archived_live_hashes` 持久化追踪已归档但仍在做种的哈希（删种后自动清理），彻底杜绝超限做种导致 `累计完成` 每次轮询无限增长。
    5. **全链路体检容器降级诚实展示**：未部署宿主机采集服务时，真实读取根目录可用磁盘，并将 7 项仅宿主机可测维度诚实标为 `未检测`（`measured: false` / `score: null`），不再伪造 `90/100` 翠绿高分。
    6. **代理分流升级真滚动 24H 小时桶与锁内聚合**：新增 `hours`（`YYYY-MM-DDTHH`）滚动 24 小时桶并无缝迁移旧日桶数据（零点不再瞬间归零），全程持锁按时间序聚合，修复客户端自愈将局域网 IP 误当域名传入的缺陷。
    7. **补全鉴权口令限流**：`GET /api/update/status` 与网络访问口令校验同步纳入防爆破限流计数（超限返回 `429`）。
  - **前端逻辑与状态修复（4 项）**：
    1. **代理分流独立通道 AbortController**：按 `overview` / `strategies` / `connections` 分通道管理并发请求，彻底修复 `Promise.all` 并发刷新时后发请求误杀侧栏 `overview` 的竞态。
    2. **修复 `portal-porcelain.js` 同名函数覆盖与失效字段**：拆分同名 `fmtCompactRate` 为 `fmtCompactMbps` / `fmtCompactBps`（消除手机吞吐被多除 `1024` 显示成 `0 B/s`），修复手机端英雄卡在线数误读 `hc.healthy` 与网络时光机误读 `tr.rxBps`。
    3. **站点设置保留运营商元数据 + 快捷设置直达系统分区 + BFCache 守护**：站点编辑器新增运营商输入框并完整保留 `isp/ispCode/plan`；代理与出口「前往设置」直接展开系统设置项；`pagehide` 对 `e.persisted` 放行防止移动端前进/后退杀停代理轮询。
  - **全站样式令牌与排版修复（5 项）**：
    1. 在 `app.css` / `porcelain-os.css` 补全 `--bg-soft` / `--surface` / `--surface-2` / `--bg-card` / `--bg-hover` / `--text-primary` / `--accent` 统一浅深别名，同步修复 `qb-monitor.css`、`clients-view.css`、`health-audit.css` 失效回退与深色模式低对比度标签。
    2. 修复 `clients-view.css` 桌面侧栏宽度下表格挤压溢出（新增容器查询 + 横向滚动保护）、经典原版首页重复「在线终端」、Porcelain 深色顶栏误带浅色投影、设置页吸顶导航偏低与全屏拓扑抽屉移动端偏移。

## v3.20.11 (2026-12-28)

- **大幅提速「一键测速」引擎与响应链路：多源并发优选国内 CDN + 4 并发流 5 秒饱和测速 + 毫秒级轻量轮询**（`portal/internet.py`、`portal/server.py`、`html/app.js`、`docs/API_CONTRACT.md`）：
  - **彻底告别默认直连海外 Cloudflare 卡顿与低速误测**：未自定义测速地址时自动并发竞速优选 5 路 HTTPS 节点（腾讯 CDN / Apple CDN / 阿里云镜像 / 中科大镜像，Cloudflare 延后 350ms 作海外兜底），3 秒短连接超时内以最快交付首段 `256 KiB` 吞吐的节点胜出并立即关闭其余探测连接，避免国内移动/联通/电信宽带直连 Cloudflare 干等 15 秒超时或仅测出几 Mbps；已配置自定义 `speedtest_url` 的环境仍严格仅测指定地址。
  - **4 并发流 + 5 秒精准测速 + 剔除慢启动**：胜出后复用已解析边缘 IP 与共享 TLS 上下文并发开启 4 路 HTTPS Range 下载流（128 KiB 缓冲块、硬上限 `5.0s` / `256 MiB`），剔除前 `0.5s` TCP 慢启动预热期，全程约 5 秒即可真实测满百兆/千兆家宽带宽，并在卡片与提示中展示实际胜出节点名与流数（如 `4流 · 腾讯 CDN`）。
  - **点击 0ms 响应 + 轻量状态接口**：新增零副作用 `GET /api/internet/speedtest` 接口，`POST /api/internet/speedtest` 立即返回 `speedtest` 状态对象；前端点击即切「优选节点...」并以 `450ms` 轻量轮询原地刷新测速进度条与实时 Mbps，不再每次轮询触发完整 `/api/internet` 侧栏重绘与路由器流量请求。

## v3.20.10 (2026-12-28)

- **彻底修复手机端「代理分流」下滑自动跳回顶部的问题，并顺手修正 Nikki / Mihomo 真实协议统计与内置节点过滤**（`html/js/portal-proxy-routing.js`、`html/css/proxy-routing.css`、`portal/proxy_routing.py`、`tests/test_proxy_routing.py`、`tests/test_frontend_v228.mjs`）：
  - **根治 5 秒轮询触发手机端强制跳回顶部**：`renderSidebar()` 与 `renderCanvas()` 不再先 `textContent = ""` 清空整块 DOM（此前紧随其后的 `refs.canvasBody.clientWidth` 读取会触发同步回流，使移动端页面高度瞬间塌缩、导致 iOS Safari 强制将 `window.scrollY` 归零弹回顶部）；改为先在替换前测量宽度，在离屏 `DocumentFragment` 中完整构建新子树后再通过 `replaceChildren()` 原子替换，同时记录并守护 `window.scrollY` 与桌面侧栏 `scrollTop`，并在 `.pr-shell` 增加 `overflow-anchor: none`。
  - **滚动/触摸与输入态智能顺延更新**：仅在「分流」页激活时挂载被动 `scroll` / `touchstart` / `touchmove` 监听（切页或后台自动卸载零残留），用户滑动惯性期间或聚焦模式下拉框/搜索框时自动顺延后台轮询与重绘，不再打断手机惯性滚动或收起原生选择器/软键盘。
  - **修复 `实时连接协议` 显示 `HTTPS / TLS 0% / 其他协议 93%`**：Mihomo 实际 `/connections` 字段为 `metadata.destinationPort`（原代码误读 `dstPort` 导致端口恒为 0），现优先读取 `destinationPort` 并兼容回退 `dstPort`（同步补齐 `sniffHost` 识别），实时连接列表也同步恢复端口显示（如 `:443`）。
  - **过滤 `核心节点延迟` 中的 Mihomo 内置伪出站（`PASS` / `PASS-RULE` / `dns-out`）**：新增 `is_builtin_non_proxy()` 排除 `Pass` / `Dns` / `Compatible` / `Direct` / `Reject` 内置类型，左侧延迟列表与测速目标仅展示真实代理节点。

## v3.20.9 (2026-12-28)

- **彻底修复 iOS Safari 手机端「链路」拓扑图设备图标全部消失/错位，并全面精修竖屏拓扑排版**（`html/js/portal-topology.js`、`html/app.css`、`html/css/porcelain-os.css`）：
  - **根治 WebKit `<foreignObject>` 缩放合成 Bug（所有设备实拍图标 100% 精准显示）**：将硬件节点的白色胶囊底框、圆角展台底板、设备实拍图（`<image>`）、矢量图标与右上角状态圆点全部重构为原生 SVG 元素（`<rect>` / `<image>` / `<circle>`），彻底消除 iOS Safari 中 `<foreignObject>` 内 `position: relative` / `filter: drop-shadow` 脱离 SVG `scale()` 导致右侧 10 台设备图标飞出视口、左侧主机图标放大错位的缺陷。
  - **消除手机端站点/终端胶囊截断与连线标签撞车**：`layoutHorizontalTree` 支持分列间距 `colGaps: [66, 32]`（根节点→站点留足 `66px` 让 `局域网 / TS 直连 / 链路待确认` 居中不压节点，站点→设备收紧至 `32px` 提升整图缩放比至 `~60%`），放宽移动端胶囊宽至 `156px` 并收紧内边距使 `嘉森小区 / 金叶小区 / 5G-WiFi / 在线终端` 完整不截断；拉大竖屏行距填补上下留白，底部悬浮控制条同步升级 iOS 26 磨砂玻璃质感。

## v3.20.8 (2026-12-28)

- **「代理实时吞吐」波形柱图颗粒度与首页「网络活动」1:1 统一对齐**（`html/js/portal-proxy-routing.js`、`html/css/proxy-routing.css`、`portal/proxy_routing.py`）：
  - **统一极细高密度针状柱颗粒度**：取消固定 `960` 拉伸视口与右侧零散粗柱，改为按容器实测像素 1:1 渲染（PC 端 `180–380` 根、手机端 `72–110` 根，`1.5–2.35px` 细柱 + `rx="1"`），并与首页「网络活动」采用完全一致的真实样本平滑线性重采样（零虚构峰值）、峰值保留降采样、上下行独立动态范围与 `0.62` 幂次视觉曲线，首分钟采样即呈现均匀细腻的双向蓝绿波形；同步将后端环形缓存扩容至 `200` 点并在标题行直接展示蓝上/绿下实时速率。

## v3.20.7 (2026-12-28)

- **首页桌面端 UI 排版重构与对齐优化（告别半屏留白、垂直堆叠与文字拥挤）**（`html/app.js`、`html/app.css`、`html/css/porcelain-os.css`、`html/css/health-audit.css`、`html/js/portal-health-audit.js`）：
  - **彻底修复「基础设施」半屏截断与「全链路体检」被挤到 Dell 3681 下方的缺陷**：`syncHomeMidBento()` 同步识别 Porcelain OS 下以 `display: none` 隐藏的 `#presenceSection`（并补齐纯 CSS 兜底），移除 `app.css` 强覆写 `.infra-body` 为 `display: flex; flex-direction: column;` 的高权重冲突规则，让「基础设施」顶栏恢复全宽，并将 `Dell 3681` 与 `全链路体检` 真正以等高 `14px` 统一圆角双卡左右并排停靠（宽屏对齐上方 5 卡列宽 `~1120px`）。
  - **小站点分组宽屏自动并排成行**：在桌面端按站点分组卡片视图下，相邻的两个小站点（各 `1–3` 台设备、合计 `≤6` 台，如 `金叶小区 (2)` 与 `5G-WiFi (3)`）自动按比例并排在同一行，消除大屏左侧阶梯式空白与无意义纵向滚动，窄屏与移动端保持原生纵向堆叠。
  - **修复「全链路体检」第 3 行维度名未生效简称的问题**：补齐后端蛇形 ID `dns_nikki` → `DNS 分流`、`qb_direct` → `0 代理红线` 映射并加大 2×4 清单列距，8 项指标文字整齐舒展无拥挤。

## v3.20.6 (2026-12-28)

- **「代理分流」新增公网 IP CIDR/按需 GeoIP 归因消除残留 `其他地区`，并为全部 55 个国家/地区匹配本地矢量国旗**（`portal/proxy_routing.py`、`html/app.js`、`html/js/portal-proxy-routing.js`、`html/css/proxy-routing.css`）：
  - **补齐公网 IP 与长尾域名地区识别**：内置 Google / Cloudflare / Apple / Microsoft / AWS / Telegram / 国内公共 DNS 与云厂商等主流公网 IP 段（零延迟本地匹配，立即识别 `172.217.x.x`、`104.18.x.x` 等直连/代理 IP）；补全 `.google`（如 `dns.google`）及 `subhd.tv` / HomeLab 常用媒体与 `*arr` 域名；对未命中的任意全局公网 IP（如 `212.69.84.246`、`162.198.146.138`，严格排除私网/CGNAT/fake-ip）在打开页面时单飞批量查询一次并持久化缓存 30 天（`ipGeoCache`，零后台轮询），自动自愈历史 `其他地区` 记录。
  - **全部 55 个国家/地区匹配本地原生 SVG 国旗**：补齐 `makeLocalCountryFlagSvg` 剩余 7 国实现 55 / 55 全覆盖（告别 Windows 浏览器 Emoji 国旗退化为字母的问题、零外链 CDN），并在「流量归属地区」表、底部 4 维排行表（PC + 手机端）、左侧核心节点延迟、地区筛选胶囊与实时连接明细中统一渲染 `16×11px` 精致微圆角国旗图标（未知项统一配简洁地球图标保持列齐）。

## v3.20.5 (2026-12-28)

- **彻底修复「代理分流」归属地区大量显示 `OTHER 其他地区` 的问题（含历史缓存自动自愈）**（`portal/proxy_routing.py`、`portal/server.py`、`html/js/portal-proxy-routing.js`、`tests/test_proxy_routing.py`）：
  - **拉取时序与多跳链路精准解析**：首次拉取前优先加载 `/proxies` 节点拓扑，升级 `_resolve_chain_locked()` 完整遍历 `chains` 全链路并递归追踪策略组 `.now` 落位真实出口节点（同时以 Mihomo 真实 `type` 区分直连/代理，避免带 emoji 的直连组误判或含「直连」字样的代理节点误判）。
  - **6 层零延迟真实地区归因 + 55 个国家/地区地图坐标**：新增读取 Mihomo 原生 `metadata.destinationGeoIP`（支持忽略 `CLOUDFLARE`/`PRIVATE` 等非 ISO 标签）；全面扩充中文机场缩写/中转对（如 `深港`、`广港`、`沪日`、`美西`、`坡县`、`HKIEPL`、`USCN2GIA`、`港01` 等）并确保先匹配海外出口再匹配中国；补充规则负载、全量 ccTLD、主流国际服务域名以及本地已测真实出口国家码回退，扩展世界地图陆地高亮至全部 55 个地区。
  - **既有历史自动自愈 + 列排版对齐**：对已落盘 `data/proxy_routing_history.json` 中历史标记为 `OTHER` 的域名/规则/节点/终端条目自动重新归因并将流量迁移至真实地区（无需手动清空历史文件）；表格对极少数无法判定的未知项改显紧凑短横 `— 其他地区` 与 2 位 ISO 码齐平对齐。

## v3.20.4 (2026-12-28)

- **手机端底部 5 键悬浮 Dock、全链路体检卡片与代理分流顶栏专项排版修复**（`html/app.css`、`html/css/porcelain-os.css`、`html/css/health-audit.css`、`html/js/portal-health-audit.js`、`html/css/proxy-routing.css`、`html/js/portal-proxy-routing.js`）：
  - **修复手机端底部悬浮 Dock 第 5 个标签（设置）掉行溢出**：清除 `html/app.css` 移动端媒体查询中遗留的 `repeat(4, minmax(0, 1fr))` 覆写，并在 `porcelain-os.css` 显式锁定 `repeat(5, minmax(0, 1fr))` 与 `min(404px, calc(100vw - 24px))` 胶囊宽度，使 `首页 / 终端 / 链路 / 分流 / 设置` 5 键始终单排等宽居中显示。
  - **精修手机端「全链路体检」卡片与历史趋势排版**：将趋势曲线 SVG 由 `preserveAspectRatio="none"` 升级为自适应宽度 + `xMidYMid meet` 等比缩放，彻底解决窄屏数据圆点与刻度文字被纵向拉扁的问题；指标切换标签升级为横向单排平滑滑动条，历史快照列表行严格锁定单行不折行（左侧时间与总分防换行、右侧核心指标单行省略对齐），并收紧移动端顶栏操作按钮间距与 `2×4` 状态行触控高度。
  - **修复手机端「代理分流」顶部分栏（`.pr-subbar`）全行折行错位**：为 `全球流向 / 分流策略 / 实时连接` 与状态徽章强制增加 `white-space: nowrap; flex-shrink: 0;` 杜绝文字折成两行；窄屏（`≤560px`）在线态自动将 `实时 · HH:MM:SS` 折叠为清爽绿色实时圆点（完整时间保留在 tooltip，`需密钥 / 未连接` 异常态仍直观保留文案），整条子导航胶囊严格保持单排对齐与充裕留白。

## v3.20.3 (2026-12-28)

- **精简「全链路体检」卡片并与主机卡（Dell 3681）左右并排停靠**（`html/css/health-audit.css`、`html/js/portal-health-audit.js`）：
  - **与基础设施主机卡并排对齐**：`#infraBody` 升级自适应容器网格——单主机（如 Dell 3681）宽度 `≥580px` 时自动 50/50 并排停靠（`[ Dell 3681 ] [ 全链路体检 ]`），双主机宽屏 `≥960px` 时三卡一行齐平，移动端自动单列堆叠。
  - **彻底去冗余精简默认态**：移除常驻 4 色图例条以及「8 个胶囊 + 8 张明细大卡」重复展示，改用极简 `2×4` 紧凑清单（色点 + 精简维度名 + 分数）配单行底栏摘要，且「详情」与「趋势曲线」默认折叠按需展开（点击任意单项也可轻展开单条明细），保留完整历史曲线与快照回看能力。

## v3.20.2 (2026-12-28)

- **彻底修复配置 Nikki 控制器后「客户端出口」一直显示「等待实测 / —」的问题**（`portal/proxy_egress.py`、`html/app.js`）：
  - **补齐服务端快照 `mode` 与 `hasProxyUrl` 字段**：此前 `ProxyEgressMonitor.get_snapshot()` 未返回 `mode`，导致 `openwrt_proxy` 模式下仅填控制器地址（未填服务端代理端口 `proxyUrl`）时，服务端返回无 IP 的空快照，前端因 `pe.mode` 缺失误判为「客户端实测」并覆盖显示 `等待实测 / —`。
  - **统一 `shouldUseClientEgressMode()` 智能回退**：当采集模式为 `client`，或 `openwrt_proxy` 模式下仅配置了 Nikki/Mihomo 控制器地址而未配置服务端代理端口 `proxyUrl` 时，客户端出口卡片自动使用浏览器端实时出口检测与本地缓存，确保任何控制器配置下均稳定显示真实客户端公网 IP、归属地、服务商与 ASN。

## v3.20.1 (2026-12-28)

- **修复「代理分流」排行工具栏与表头重叠，以及保存控制器配置后「客户端出口」变空白的问题**（`html/css/proxy-routing.css`、`html/js/portal-proxy-routing.js`、`html/app.js`）：
  - **消除 `.pr-rank-bar` 同名样式冲突**：将行内 `4px` SVG 占比条类名改为 `.pr-share-bar`，修复其意外覆盖顶部排行工具栏 `.pr-rank-bar` 高度导致「热门域名 / 筛选框」与下方「目标域名」表头重叠的问题，并补齐工具栏最小高度与下间距。
  - **修复「客户端出口」保存配置后误清空**：`client` 模式下保存代理控制器配置（如填写 Nikki Secret）时不再用服务端空快照覆盖浏览器实测 `proxyEgressPayload`；新增 `api.ip.sb` 作为客户端出口第 3 路 CORS 回退源，并在未取到 IP 时诚实显示「等待实测 / 出口检测失败」且切回首页自动补测。

## v3.20.0 (2026-12-28)

- **新增首页「qBittorrent 下载状态侦测」可排序独立卡片模块（零第三方依赖、严格 CSP、低功耗、TV 端完全隔离）**（`portal/qb_monitor.py`、`portal/server.py`、`html/css/qb-monitor.css`、`html/js/portal-qb-monitor.js`、`html/index.html`、`html/app.js`、`html/sw.js`、`install.sh`、`scripts/gen-checksums.py`、`tests/test_qb_monitor.py`）：
  - **灵活配置与自动隐藏**：通过 `portal.env` 可选注入 `QB_API_URL`（如 `http://127.0.0.1:8085`，未配置时首页自动隐藏且零网络请求）、可选 `QB_WEB_URL` 前端一键跳转地址（未设时亦自动关联已注册的 qBittorrent 设备地址）以及可选 `QB_USERNAME` / `QB_PASSWORD`（免密直连优先，403 时自动走 `/api/v2/auth/login` Cookie 鉴权，永不泄露凭据）。
  - **4 项核心指标 + 删种不减持久化账本**：严格按状态区分 **正在下载**（`downloading`/`forcedDL`/`checkingDL`/`allocating`）与 **等待中**（`stalledDL`/`queuedDL`/`metaDL`/`pausedDL`/`stoppedDL`/`checkingResumeData`），并以 `data/qb_stats.json` 原子落盘按 `hash` 去重统计 **今日完成**（本地时区 `00:00–24:00`）与 **累计完成**（超过 2000 条自动滚动归档至 `archived_completed_count`，即使删种或 `*arr` 清理后累计计数仍永久准确，损坏自动 `.corrupt.<ts>` 隔离）。
  - **实时速率、DHT 与可展开任务进度列表**：实时展示下载/上传总速、连接状态与 DHT 节点数；点击展开当前活跃与等待任务列表（状态胶囊、分类标签、原生 `<progress>` 进度条、单任务速度与剩余时间）；qB 离线或超时时诚实展示降级提示与上次缓存时间（SWR 15 秒缓存、3 秒请求超时、零后台轮询线程），并完整接入首页自定义布局排序与显隐，适配浅/深双主题（unifi 主题 & 经典原版）与移动端。
  - **新增接口**：`GET /api/qb/status` 与受 `_guard_write()` 保护的 `POST /api/qb/refresh`（含 2 秒防抖冷却）。

## v3.19.1 (2026-12-28)

- **「代理分流」页面字重层次与视觉排版精修（PC + 手机端）**（`html/css/proxy-routing.css`、`html/js/portal-proxy-routing.js`）：
  - **全面收敛字重告别过粗突兀**：全页清零 `font-weight: 700`，确立三层克制字阶——正文、域名、节点名、上传下载与表格行统一为 `400` 常规体，关键延迟、占比与状态标签采用 `500` 中等体，仅区块标题、激活页签与最右侧 `24H 累计` 列使用 `600` 半粗体，并显式继承 `var(--font-sans)`。
  - **桌面端对齐与布局比例精修**：顶部子导航栏左缘与左侧 `260px` 统计栏对齐并将状态徽章与刷新按钮轻量化；左侧栏升级 `position: sticky` 随滚动吸顶停靠告别底部留白；节点列表新增固定 `21px` 地区代码列并自动去除重复前缀（如 `HK HK 香港 02` → `HK 香港 02`）；世界地图裁剪空白南极边距并限定 `max-height: 286px` 与右侧紧凑地区表顶部齐平，柔化陆地底色、弧线粗细与双向吞吐细柱；手机端同步收敛字重与卡片间距。

## v3.19.0 (2026-12-28)

- **新增全屏「代理分流（Proxy Routing）」监控与管控页面（PC 端 + 手机端，纯原生零依赖、严格 CSP、TV 端完全隔离）**（`portal/proxy_routing.py`、`portal/server.py`、`portal/clients.py`、`html/js/portal-proxy-routing.js`、`html/css/proxy-routing.css`、`html/index.html`、`html/app.js`、`html/app.css`、`html/sw.js`、`install.sh`、`scripts/gen-checksums.py`、`tests/test_proxy_routing.py`）：
  - **5 标签主导航与 PC/手机双端适配**：在 PC 左侧图标导航栏与手机端 iOS 26 液态玻璃悬浮 Dock 中新增第 4 项 **「分流」**（快捷键 `4`，设置顺延为 `5`）；PC 端进入「分流」页自动收起首页全局 Internet 侧栏，呈现干净的「图标栏 | 268px 代理统计侧栏 | 自适应主画布」商业级 UniFi 瓷白双栏布局；手机端自动重组为 iOS 26 16px 圆角卡片流与零横向溢出的紧凑卡片排行行，浅色/深色双主题精调。
  - **三子页完整覆盖（全球流向 / 分流策略 / 实时连接）**：
    - **左侧统计侧栏**：代理核心运行态与模式切换下拉框（智能分流 / 全局代理 / 全局直连）、内核版本/网络栈与内存/活跃连接直达/分流规则数、周期代理 vs 直连分布 SVG 双色条、核心节点延迟 + 一键「重测延迟」、实时连接 4 协议占比条（HTTPS/TLS · QUIC/UDP · DNS/DoH · 其他）、应用流量 8 分类统计。
    - **全球流向画布**：上传蓝 ↑ / 下载绿 ↓ 高密度双向镜像实时吞吐 SVG 柱图 + 峰值读数；内置零外链原生矢量 **SVG 世界地图**（华东原点发出的蓝色代理 / 绿色直连曲线弧线与可点击筛选的地区光点）+ `24H / 7天 / 30天 / 90天` 周期切换与可展开地区占比表；底部 4 维度排行（`热门域名 | 规则命中 | 出口节点 | 活跃终端` + 实时关键词筛选 + 点击地图地区联动过滤）。
    - **分流策略与实时连接**：完整展示 Mihomo/Nikki 策略组节点列表与延迟色标，支持点选切换节点与单组测速（走 `_guard_write()` 鉴权与 CSRF 防护）、规则搜索，以及可暂停/过滤/断开的实时连接明细（自动关联局域网终端名称）。
  - **严格真实数据源 + 90 天原子持久化 + 低功耗按需加载**：仅对接真实 Nikki / Mihomo External Controller REST API（复用设置内 `proxy_egress.controllerUrl/Secret`、环境变量 `MIHOMO_CONTROLLER_URL/SECRET` 或本机 `127.0.0.1:9090`，绝不构造演示假流量），单飞防并发、零后台常驻线程、切页/后台/低功耗自动停表；90 天每日汇总原子落盘至 `data/proxy_routing_history.json`（损坏自动 `.corrupt.<ts>` 隔离）；前端脚本按需懒加载（`data-lazy-proxy`），全文件零 `.style.*` 与零 `innerHTML`。

## v3.18.0 (2026-12-28)

- **新增「全链路健康体检（Health Audit）」模块**（`portal/health_audit.py`、`portal/server.py`、`html/js/portal-health-audit.js`、`html/css/health-audit.css`、`html/index.html`、`html/app.js`、`html/sw.js`、`install.sh`、`scripts/gen-checksums.py`、`tests/test_health_audit.py`）：
  - **8 维度全链路体检与四色分级评分**：挂载于「首页 → 基础设施（`#infraBody`）」，覆盖整机健康与内存、5G Wi-Fi 与多核、策略路由与跨站、公网 IPv6、DNS 与 Nikki 分流、下载 0 代理红线（一票否决）、防火墙与远程安全、全部容器与核心服务 8 个维度，输出 0–100 综合评分及四色状态灯（完美 `90+` 翠绿 / 良好 `75–89` 淡绿 / 差 `50–74` 黄色 / 超级差 `<50` 或触发红线 红色）。
  - **低功耗手动触发 + 原子 JSON 历史归档**：零后台常驻轮询线程，仅通过 `POST /api/health-audit/run`（走 `_guard_write()` 鉴权与 CSRF 防护）手动触发单飞检测并带 8 秒防抖冷却；SWR 缓存上次体检快照（带 `ageSec` / `stale` 诚实标注），原子落盘至 `data/health_audit_history.json`（保留最多 300 条，损坏文件自动 `.corrupt.<ts>` 隔离）。
  - **原生内联 SVG 趋势曲线与快照回看**：支持切换综合评分四色区间 / CPU 温度 / 可用内存 / Wi-Fi 上行 / 国内延迟 / IPv6 延迟 6 项历史曲线，点击任意数据点或历史行即可通过 `GET /api/health-audit/snapshot?id=<id>` 回看完整 8 维度快照；严格零第三方依赖、零 `.style.*` 与 `innerHTML`（Strict CSP），TV 端完全隔离。
  - **可选宿主机只读采集 Agent 接入**：支持经 `portal.env` 注入 `HEALTH_AUDIT_URL`（仅允许 `http://` / `https://`）与 `HEALTH_AUDIT_TOKEN`（`Authorization: Bearer` 鉴权）对接宿主机只读采集服务；未配置时自动降级为容器内只读基础采集，100% 兼容所有既有部署。
- **既有回归用例同步**：更新 `tests/test_v29_features.py` 以对齐当前 4 项内置互联网探测目标（`alidns` 关键目标 + `apple` / `cloudflare` / `google`），全套 Python / 前端 / TV 测试 100% 全绿。

## v2.33.1 (2026-12-14)

- **修复浅色 / 深色模式切换布局位移与异步配色闪烁**（`html/app.css`、`html/app.js`）：
  - **统一双主题 6px 纤细滚动条**：移除原仅作用于 `[data-theme="dark"]` 的 `::-webkit-scrollbar { width: 6px; height: 6px; }` 差异规则，统一应用于浅色与深色双主题（浅色半透明中性滑块、深色冷灰滑块，并补齐 Firefox `scrollbar-width: thin`），彻底消除 Windows 浏览器切换深浅色时因原生 15px 滚动条与 6px 滚动条互换导致的 9px 整页水平位移（424–479 个元素跳动 → **0 个**）。
  - **消除暗色缩略图尺寸与内边距覆盖**：移除 `[data-theme="dark"]` 下桌面表格、移动列表、设备详情抽屉与全局搜索框产品实物图的 `padding` / `width` / `height` 差异覆写，暗色仅叠加柔光背板与投影，实现浅色与深色切换零像素尺寸变化。
  - **单帧原子主题切换**：新增纯 CSS `.theme-switching` 瞬时停用过渡类（严守零内联样式 CSP），在 `applyThemeMode()` 实际翻转深浅主题时于同一渲染帧完成全部颜色更新，消除不同组件边框/背景异步滞后感。
- **恢复远程 / Tailscale 访问与面板展开时的代理出口显示**（`html/app.js`）：
  - 修复 `isRemoteLowPowerMode()` 为真时（如通过 Tailscale 访问 PC 端或手机端下滑查看 Internet 面板），虽然左侧 Internet 面板可见并正常加载服务器出口，但 `fetchProxyEgress()` 被 `!lowPower` 拦截导致 `#ipEgressProxyGroup` 永久隐藏的问题；现于面板可见时执行一次初始检测/展示缓存（仍严格保持远端零后台定时轮询，不干扰 Tailscale 120 秒空闲回收）。
  - 同步补齐手机下滑进入 Internet 面板、PC 展开折叠侧栏及点击顶栏 Internet 刷新按钮时的代理出口加载，并避免服务端模式首请求异常或未配置代理地址时静默消失。

## v2.33.0 (2026-12-14)

- **第一阶段 · 数据准确性与可信度专项修复（A01–A06）**（`portal/internet.py`、`scripts/remote-agent.py`、`html/app.js`、`html/index.html`、`html/app.css`）：
  - **多站点 Internet 数据严格隔离与防竞态（A01）**：统一 `resolveSelectedInternetSite()`、引入 `inetSiteSwitchSeq` 切换序列号与 `cancelRateAnim()` 取消旧站点 rAF 动画，修复切换至远端站点后实时流量、24h Internet Health 及首页摘要仍显示本地 OECT 数据的串台问题；远端 Agent 不可用或数据过期时明确展示状态，绝不借用本地数据填充。
  - **链路页事件记录与中文状态全覆盖（A02/A03）**：修复 `renderDiagnostics()` 事件记录读取 `ev.device` / `ev.time` 字段错位导致的空白设备名与时间；补全 `formatServiceStateZh()` 对 `tcp_only` / `http_error` / `shortcut_only` / `unknown` 的中文映射并替换概览异常面板残留原始英文状态码。
  - **网卡速率采样防畸变（A04）**：后端与 `remote-agent.py` 统一基于单调时钟处理首次冷启、超过 60 秒空闲间隔、计数器回绕/重启及网卡切换（清空旧序列），返回 `calibrating` 校准态；修复前端 `animateRateValue()` 将 `null` 强转为 `0 Kbps` 的缺陷，同时为远端 Agent 补齐 24 点紧凑流量序列。
  - **真实时间比例 X 轴与断点断线（A05）**：响应趋势图（`>10m` 断线）、实时流量图与首页迷你 Sparkline（`>65s` 断线）均改为按真实时间戳线性映射 X 轴，避免断采后绘制虚假斜线。
  - **Internet Health 5 态比例分桶（A06）**：30 分钟桶由“一票否决”升级为 5 态比例语义（正常 / 轻微波动 / 网络降级 / 严重异常 / 未采样），后端输出 `okSamples` / `degradedSamples` / `downSamples` / `maxConsecDown`，前端补齐 5 色图例与采样明细提示。
- **第二阶段 · 移动端低功耗、零重建渲染与局域网 HTTP 一等体验（A07–A10、B02）**（`html/app.js`、`html/index.html`、`html/app.css`）：
  - **首屏低功耗与本地站点门控（A07）**：将移动端 `inetViewObs` 收紧为 `rootMargin: "0px", threshold: 0.05`，消除首页顶部静止时误触发 `/api/internet/traffic` 后台轮询；查看远端站点时同步跳过无意义的本地 5s 流量轮询。
  - **设备列表原地遥测补丁（B02）**：将高频波动的延迟与探测状态移出 `renderDevices()` 结构签名，卡片、表格与手机列表均通过 `patchDeviceDynamicTelemetry()` 原地更新状态点、文案与延迟，实现 30 秒状态刷新 **0 次设备 DOM 重建**。
  - **局域网 HTTP 一等设置体验与非侵入式版本更新提示（A08）**：HTTP 环境下以平和无告警方式呈现局域网标准运行状态，隐藏无效的 Cache Storage 清理按钮，打开设置不再自动连发 `/manifest.json` 与 `/api/health`；新增 `#versionDriftBanner` 服务端版本变化提示条（支持「稍后」会话静默与编辑态保护，绝不自动刷新循环）。
  - **iOS Safari HTTP 剪贴板加固与手机链路页重排（A09/A10）**：加固 `fallbackCopy()` 的 `Range` / `setSelectionRange` 选区、16px 防缩放及滚动焦点恢复；手机端将拓扑图例与缩放栏移出 SVG 覆盖层实现零遮挡，存在异常时自动将「异常与原因分析」提升至拓扑上方，并加固 320px 超窄屏卡片与摘要防截断。
- **第三阶段 · 跨屏响应式、触控热区、Speedtest 诚实化与品牌资源（B03–B06、B08–B10、C01）**（`html/app.css`、`html/app.js`、`html/index.html`、`html/brands/dnspod.svg`、`html/asset-map.json`、`html/sw.js`、`portal/*.py`、`docs/HTTPS-DEPLOYMENT-GUIDE.md`）：
  - 修复 `.topbar` 安全区级联覆盖（B03）；补齐 640–959px 平板 3 列设备 / 5–6 列终端断点，拉大 PC 中/大图标视觉梯度，并在表格视图显示独立地址列时隐藏名称下重复 IP 以消除 1440px 横向滚动条（B04）。
  - 扩大手机在线终端工具栏按钮至 `36×36px`（有效热区 `44×44px`），移动端网络质量采用紧凑 3 列网格，视口迁移后自动同步流量图宽（B05）；移除首页概览重复刷新按钮、清理过时动效文案并右对齐手机单按钮设置行（B06）。
  - Speedtest 隐藏恒为空的上传占位并明示「单流下载来源与体积」（B08）；同步更新 `#iosStatusBarMeta`（B09）；统一 6 处后端动态 `HomelabPortal/{__version__}` User-Agent 与前端版本号回退，修正 HTTPS 文档 `/opt/homelab-portal/data` 路径与飞牛 `trim_nginx` 443 端口警告（B10）；新增本地矢量 `brands/dnspod.svg` 并精简 Tailscale 端口映射展示（C01）。
- **第四阶段 · 冗余代码与资产治理及运维稳健性（B01、B07）**（`html/app.js`、`html/app.css`、`html/index.html`、`install.sh`、`assets/`）：
  - 精准移除不可达的旧版独立服务中心代码与 DOM、旧 `.mob-inet-card` 残留以及 6 个未引用旧资产文件（`assets/`，共减重 `725.1 KB`，`app.js` / `app.css` / `index.html` 合计精简约 1,500+ 行），完整保留设备多服务编辑能力。
  - `install.sh` 新增升级前双挂载点（`INSTALL_DIR` 与 `/tmp`）`df -Pm >= 80MB` 磁盘空间预检；为 `homelab-portal.service` 补充 ARM64 友好的 `MemoryAccounting=true` / `MemoryHigh=128M` / `MemoryMax=256M` / `TasksMax=128` 限额（严格不启用 `NoNewPrivileges=yes`，保障 `sudo` 一键自升级可用）。
- **第五阶段 · 轻量设备监控策略（C04）**（`portal/security.py`、`portal/probe.py`、`html/index.html`、`html/app.js`）：
  - 为每台设备新增可选 `monitorMode`（`always` 常驻在线 / `on_demand` 按需在线不报红警 / `shortcut_only` 仅快捷访问跳过周期探测），100% 向后兼容旧版 `devices.json`（省略自动视为 `always`），并在健康度分母、异常统计、通知抑制与三路编辑冲突合并中保持全链路一致。

## v2.32.0 (2026-12-14)

- **Enhanced PWA 专项增强完整移植至 Homelab Precision UI 架构**（`html/manifest.json`、`html/sw.js`、`html/index.html`、`html/app.css`、`html/app.js`、`portal/security.py`、`docs/`）：
  - **Web App Manifest 与暗色冷启防闪白**：补齐显式 `"id": "./"`（平滑兼容现有主屏幕图标）、分离 `any` 与 `maskable` 图标、补齐 `180×180` Apple Touch Icon 与 Precision UI 双色 `<meta name="theme-color">`（`#FFFFFF` / `#10141B`），并增加暗色冷启首帧防白屏样式。
  - **Service Worker 融合持久媒体缓存与受控无感更新**：保留 `homelab-portal-media-v1` 持久媒体桶（升级零重下未变更设备图，上限 64 条）与 3 路有界并发；新增版本锁定 `/app.css?v=2.32.0` 与 `/app.js?v=2.32.0` **Cache-First** 秒开、HTML 2.2s 快速离线回退、`waiting` 等待态受控激活（含 `SKIP_WAITING` / `GET_SW_INFO` / `PURGE_OLD_CACHES` 通信协议、编辑态防打断门禁与 15s 重载防循环熔断）。
  - **私有 HTTPS 反向代理入口分类与部署文档**：修复 `portal/security.py` `classify_portal_entry()` 在私有 HTTPS 域名经可信本机反代接入局域网客户端时误判为 `unknown` 的问题（拒绝伪造回环 IP）；配套移植 [私有 HTTPS 部署指南](docs/HTTPS-DEPLOYMENT-GUIDE.md) 与 [PWA 审计架构文档](docs/PWA-AUDIT-AND-ARCH.md)。
  - **离线恢复体验、横屏安全区与 iOS 设置页 PWA 诊断**：强化 `/api/health` 实测连通、区分断网/重连/恢复绿条提示与非敏感同步时钟；补齐 iPhone 横屏左右安全区与零内联样式防误触下拉刷新（避让左边缘返回与拓扑/嵌套滚动区）；iOS 分组设置页「PWA 与应用」新增 13 项实测诊断网格与 4 项安全操作（清理旧版静态缓存仅清理过期壳桶，保留设备、图片与偏好配置）。

## v2.31.0 (2026-12-14)

- **Homelab Precision UI 全平台高级视觉设计升级**（`html/index.html`、`html/app.css`、`html/app.js`）：
  - **统一三入口架构（首页 · 链路 · 设置）**：移除独立服务页，首页优先展示核心硬件设备与四列静态在线终端，下方以 Bento Grid 融合网络概览（PC 左侧 Internet 面板保持默认展开不重复复制）；链路页专注融合拓扑与诊断；完整向后兼容旧版 `#topology` / `#diagnostics` / `#overview` / `#network` / `#services` 路由。
  - **统一 Homelab Precision UI 设计系统**：收敛分散的 `:root` 主题变量，建立精修浅色（`#F2F4F7 / #FFFFFF / #E4E8EE / #087DF0 / #159A77 / #D99A36`）与深蓝灰 Linear 暗色（`#10141B / #1A202A / #2A3442 / #4295FF / #35C69B / #E8AF59`）双体系、4px 间距系统、500–650 字重排版层级与等宽数字规范，明确主设备 / 网络指标 / 在线终端 / 系统设置四级卡片视觉层次。
  - **首页顶部紧凑网络摘要与视口驱动降耗**：手机端顶部融合当前站点、运营商、核心设备在线数、节点下载/上传速率、真实延迟及极细 Sparkline（高度 `74–94px`，严格标注节点接口与服务端/客户端来源）；通过 `IntersectionObserver` 监控首页下方网络概览与移动端 Internet 面板视口状态，离开可视区自动暂停实时刷新与图表重绘。
  - **工程控制台链路页、iOS 原生分组设置与克制动效**：链路页配备点阵拓扑画布与清晰静态连线（取消持续流光、呼吸与闪烁动效）；设置页升级为 6 组 iOS 原生分组列表（图标底板、左缩进细分隔线、可折叠子配置）；补充兄弟打印机 90% 光学比例补偿与深色模式硬件轮廓背光。

## v2.30.8 (2026-12-13)

- **手机端顶部全局快捷工具栏优化**（`html/index.html`、`html/app.js`、`html/app.css`）：
  - **顶栏 4 图标统一排布**：右侧统一为「刷新 · 升级 · 搜索 · 更多」（20px 等粗 SVG 图标、44×44px 无边框触控区，保持顶栏高度与安全区不变；320px 极窄屏优先压缩品牌标题且绝不缩小按钮热区，PC 端布局零变动）。
  - **按页面上下文分派的全局刷新**：复用现有接口与防重机制，设备页刷新设备与终端状态，网络概览刷新 Internet/出口/监控状态，链路诊断仅刷新链路快照（不自动触发全量诊断与测速），服务页刷新服务配置与状态，设置页仅刷新只读版本/备份/PWA 状态（不覆盖未保存表单）；带平滑旋转、连点锁定与超时恢复，禁止 `location.reload`。
  - **全局服务端升级按钮与状态同步**：复用现有版本检查与安全升级流程，支持默认中性灰蓝、发现新版本品牌蓝 + 5.5px 静默蓝点（无红角标/无闪烁）、检查中轻加载环、升级中进度态（点开仅恢复实时进度不重复触发）；弹窗区分服务端升级、PWA 前端缓存更新与普通数据刷新，并从「更多」菜单移除重复的刷新与检查更新入口。

## v2.30.7 (2026-12-13)

- **修复 Internet Health 长期橙色「异常」（50%）误判**（`portal/internet.py`、`html/app.js`）：
  - **根因**：旧逻辑在全部国内关键目标（如阿里 DNS）均正常时，仍用 `all_ok == len(results)` 把非关键目标（`critical: false`）及已交由客户端浏览器直测的 `www.google.com` 服务端受阻结果计为 `degraded`，导致国内直连 OECT 每分钟都记录为橙色异常（`50%`）。
  - **修复**：服务端国内宽带健康度严格依据国内关键目标判定（排除 `critical: false` 与客户端直测的 `www.google.com` / `google.com`，当且仅当关键目标部分或全部失败时才记 `degraded` / `down`）；并在重启加载时自动丢弃旧版 v1 被误判污染的 `degraded` 槽位（绝不伪造绿色历史，保留真实 `ok` / `down` 历史），升级后 1 分钟内即恢复真实绿色健康条。

## v2.30.6 (2026-12-13)

- **Unified Workspace 全平台视觉二次精修**（`html/index.html`、`html/app.js`、`html/app.css`）：
  - **设备页精修**：顶部状态摘要条与最近访问改为无边框紧凑样式，最近访问支持一键隐藏并在显示设置/首页布局中随时恢复；手机 3 列小图标卡片支持品牌与型号两行排布（完整显示长型号不截断），小尺寸卡片默认精简展示纯 IP（完整 URL/端口保留于跳转与复制）；在线终端柔化边框对比度并将移动端卡片高度由 `54px` 压缩至 `50px`（PC `44px → 40px`）。
  - **网络页与「网络质量」单卡融合**：将「响应耗时」与「Internet Health」合并为一张「网络质量」卡片（PC 左侧栏与手机网络概览共享同一 DOM，零重复请求），压缩实时速率卡片无效留白；审计并修正 Internet Health 48 槽 Tooltip 字段（`startTs`/`endTs`、`okCount`/`totalCount`）并清晰区分正常、部分异常、探测失败、采样不足（`<6` 次采样斜纹低饱和标记）及未采样 5 态语义（保持后端算法不变）；IP / 出口 Key-Value 行高统一至 `30px` 并明确标注「服务器出口」与「客户端出口」数据来源。
  - **服务页 Apple 应用启动台改造**：顶部精简为单行标题 + 软件/工具双计数 + 折叠搜索 + 更多菜单 + 单一「+ 添加」，删除空状态重复添加按钮并轻量化提示；分类标签改为单行横向平滑滚动不换行；软件服务升级为 Apple 启动台 40–44px 圆角图标网格（手机 4 列 / PC 4–8 列容器自适应）；快捷工具保持手机 3 列紧凑卡片，SSH 仅展示简洁名称（如 `群晖 SSH`、`OpenWrt SSH`、`OECT SSH`），全局搜索/宽带测速/链路诊断分别换装搜索/仪表盘/拓扑语义图标，且移动端隐藏桌面专属 `⌘K` 提示。
  - **全平台尺寸与安全区统一**：移动端页面标题统一为 `24px`、底部导航主体 `52px`（单次计算 `safe-area-inset-bottom`）、严格零内联样式与 CSP 零降级。

## v2.30.5 (2026-12-13)

- **暗色模式专项 UI 修复**（`html/app.css`）：
  - **修复手机小/大图标与「重试检测」标签重叠遮挡**：移除移动端 `[data-theme="dark"] .u-card-thumb.is-product-photo` 硬编码 `height: 66px / max-height: 58px` 高优先级覆盖规则及 `-10px` 负上边距，明确 `.st-inline` / `.u-card-actions`（`z-index: 2`）与设备图（`z-index: 1`）层级，并精修手机 3 列小图标模式下的异常标签尺寸，彻底解决暗色模式下设备图盖住「重试检测」文字的问题。
  - **修复暗色主题品牌蓝变量被后置 `:root` 覆盖的级联缺陷**：将暗色变量块提升为 `:root[data-theme="dark"]` 并清理重复 `:root` 覆盖，恢复高对比 `#58A4FF` 活跃态（站点标签、底部 Dock、链接）与 Apple 暗色 `#0A84FF` 主按钮白字对比度，同时修正两处未定义色值变量（`--st-err`、`--st-ok`）。
  - **暗色材质与硬件轮廓精修**：全端统一暗色卡片柔化半透明细边框（`rgba(255,255,255,0.085)`），略微提升深色设备实物图背后的柔和径向背光与边缘轮廓清晰度。

## v2.30.4 (2026-12-13)

- 修复「服务」页卡片（全局搜索 / 宽带测速 / 链路诊断等）底部中文副标题被纵向裁切的问题：`.svc-tile` 由固定高度改为自适应 `min-height`（桌面 `100px` / 手机 `88px`），并为 `.svc-tile-name` / `.svc-tile-dev` 补充 `flex-shrink: 0`、`line-height: 1.42` 与底部 1px 安全留白，彻底避免 Flex 压缩裁剪中文字体底部笔画。

## v2.30.3 (2026-12-13)

- 补齐升级入口可见性：手机右上角「...」菜单常驻「检查软件更新」选项，设置页「关于」卡片恢复醒目「检查更新」按钮（保留「PWA 与应用」入口），并为移动端手动检查更新补充即时 Toast 反馈与异常提示。

## v2.30.2 (2026-12-13)

- 移除顶部导航栏 `.topbar` 的 `backdrop-filter: blur(12px)` 与移动端 `translateZ(0)` 合成层冲突，恢复纯实色清晰顶栏，彻底消除 iOS Safari/PWA 顶部 Logo 与文字发虚模糊及滚动透底发灰问题；同时将手机底部导航栏背景不透明度提升至 `0.94`。

## v2.30.1 (2026-12-13)

- **手机端两项视觉精修**：
  - **服务页分类栏防遮挡**：`.svc-filter-bar .site-tabs` 改为自动换行完整展示（`flex-wrap: wrap` + 移动端紧凑胶囊内边距），彻底消除右侧「快捷工具」被裁切半字的问题；SSH 快捷工具卡片标题改为设备原名、副标题展示 `SSH · 地址`，避免设备名称被截断。
  - **实时速率折线图铺满全宽**：对齐移动端 `.net-mob-inet-slot .inet-traffic-chart svg` 高度（`80px`）与 `renderInternetTrafficOnly()` `viewBox` 高度（移动 `80` / 桌面 `60`），并在切入「网络概览」后按 `rAF` 按实际容器宽度重绘，消除 SVG 缩放导致的左右留白。

## v2.30.0 (2026-12-13)

- **全平台信息架构重组与 UI/UX 升级（`设备 · 网络 · 服务 · 设置`）**：
  - **全局一级导航重组与旧路由兼容**（`html/index.html`、`html/app.js`）：PC 左侧导航栏与手机底部 Dock 统一升级为「设备 · 网络 · 服务 · 设置」四入口；旧路由 `#topology`、`#diagnostics`、`#overview` 自动平滑映射至「网络」中心对应子页并保留独立滚动位置。
  - **首页「设备」轻量化减重**：手机端移除重型 Internet 卡片与内嵌概览图表，改用单行轻量状态摘要条（`#devBriefBar`），打开首屏优先直达 6 台核心设备与 4 列紧凑在线终端；PC 端保持默认展开的左侧 Internet 面板，右侧聚焦核心设备（大/中/小模式）与紧凑在线终端。
  - **统一「网络」中心（`网络概览 | 链路诊断`）**：
    - **网络概览**：手机端通过单 DOM 视图宿主迁移（`syncInternetHostForViewport`）原生嵌入完整 Internet 面板（站点监测切换、实时网速、统一 IP/出口、双列网络质量、手动 Speedtest）与服务健康/响应趋势/耗时排行，彻底消除重复抽屉与重复请求；PC 端不重复复制左侧 Internet 面板，专注宽屏多列分析图表。
    - **链路诊断**：深度融合拓扑与诊断——PC 宽屏下 62%/38% 左右并列（左拓扑 + 右异常原因分析/Tailscale 路由/客户端信息），异常项支持一键「定位节点」高亮拓扑，详细双层探测报告默认折叠（异常或手动完整诊断时自动展开）。
  - **新增独立「服务」应用启动台**（`portal/security.py`、`html/app.js`、`html/app.css`）：100% 复用并向后兼容设备 `services[]` 配置（安全扩展 `category`、`pinned`、`hidden`、`order` 与服务图标），手机固定 3 列 / PC 4–6 列自适应网格，支持搜索/分类筛选/置顶/隐藏/管理弹窗与随设备智能远程地址改写（Tailscale/MagicDNS/自定义域名）；「快捷工具」仅聚合真实已配置 SSH 快捷复制与内置入口，零虚假服务与零额外后台探测。
  - **低功耗与页面生命周期强化**：手机端离开「网络 → 网络概览」后彻底停止 Internet 网速轮询与图表刷新；非活动视图暂停拓扑与图表动画；系统设置重新梳理为 6 大清晰分组（设备与服务、外观与交互、性能与刷新、PWA 与应用、数据管理、关于）。

## v2.29.20 (2026-12-13)

- **基于最新 Loon 升级日志（0 Connection reset）的 4 项定向性能精修（完整保留升级期 2s `/api/update/status` 轮询）**：
  - **`/api/update/check` 请求锁、限次阶梯跟进与后端节流**（`html/app.js`、`portal/server.py`）：前端增加 `updateCheckInFlight` 请求锁、`dedupe = true` 并发单飞及 `updateCheckFollowupCount < 5` 阶梯退避（`2.5s → 3s → 4s`，新检查与完成立即清理旧计时器）；后端对 `force=1` 纳入 `allow_force_refresh("update_check")` 2s 节流，消除检查期间重复触发与无限跟进。
  - **`/api/status` 与 `force=1` 短窗去重**（`html/app.js`）：`force=1` 新增 `1500ms` 短窗冷却（`STATUS_FORCE_COOLDOWN_MS`）并全量开启并发单飞去重；`force=1` 完成后同步刷新 `lastStatusAutoAt`，避免紧随其后的普通自动轮询重复请求。
  - **`/api/backups` 按版本缓存按需读取**（`html/app.js`）：以 `(revision, fetchedAt < 60s)` 内存缓存历史备份列表并开启单飞去重，设备列表未变更时重复进入设置页零多余请求，恢复备份或设备变更后自动失效。
  - **静态设备图/品牌图标跨版本持久缓存**（`html/sw.js`、`portal/server.py`）：Service Worker 将 24 张设备图片与品牌/回退 SVG 拆分至独立持久桶 `homelab-portal-media-v1`（升级安装命中即跳过网络下载、激活期保留该桶），服务端对图片补充 `stale-while-revalidate=604800`、对匹配当前版本的 `?v=` JS/CSS 下发 `public, max-age=86400`、对 `/sw.js` 严格下发 `no-cache, no-store, must-revalidate` 与 `Service-Worker-Allowed: /`。

## v2.29.19 (2026-12-13)

- **专项性能优化与网络连接稳定性加固（消除升级期 47 次短连接爆发与 TCP `Connection reset`）**：
  - **有界 HTTP/1.1 Keep-Alive 与防 `RST` 保护**（`portal/server.py`）：静态资源（`200`/`304`）与 JSON API 升级为受控 HTTP/1.1 Keep-Alive 复用（单连接最多 50 次请求、15s 空闲回收远低于 Tailscale 120s 回收阈值、活跃连接 >20/32 自动降级 `Connection: close` 防止连接堆积与槽位饥饿、4xx/5xx 强制关闭、启用 `TCP_NODELAY`、监听队列扩容至 `128`）；并发满载返回 503 前排空对端请求缓冲，消除内核 TCP `RST`（`LNWGv2TCPPCBHolder -14`）。
  - **Service Worker 有界并发预缓存**（`html/sw.js`）：`install` 阶段将核心外壳与 24 张静态图片的预缓存由 30 路无限制并发改为 `INSTALL_CONCURRENCY = 3` 限流池，彻底消除升级重载瞬间 30～47 条 TCP 建连风暴。
  - **统一前端无重叠刷新调度器 `refreshScheduler`**（`html/app.js`）：以串行自调度 `setTimeout` + 自动失败退避 + 后台一键 `stopAll()` 全面替换全站剩余 4 处 `setInterval`（全站 `0` 个 `setInterval`），杜绝慢请求重叠与异常持续空打。
  - **在线终端后端缓存对齐 60s**（`portal/presence.py`）：将默认缓存 TTL 从 `30s` 调整为 `60s`，局域网 ARP/MiIO/TCP 探测频率减半（手动刷新仍即时探测）。

## v2.29.18 (2026-12-13)

- **基于真实 Loon 日志的网络请求审计与移动端低功耗专项优化**：
  - **彻底消除浏览器自动 `HEAD` 远程设备探测（P0）**：移除切入诊断页、切换地址偏好、状态刷新及网络变化时的自动全量 `HEAD` 探测，改为诊断页独立「检测客户端可达」按钮与设备详情抽屉「单设备检测」严格手动触发，不再唤醒金叶/OpenWrt 的 Loon Tailscale 会话。
  - **统一只读 API 并发单飞去重与重复补发消除（P0）**：`fetchJsonWithTimeout` 支持只读请求并发共享同一在途 Promise（彻底消除 `/api/internet` 67ms 并发重复）并增加短时自动冷却；移除诊断页 30s 后台轮询触发的 `1.7s` 重复 `/api/status` 补发与后台 `/api/internet` 二次补发；合并 `visibilitychange` / `pageshow` / `online` 为 250ms 防抖恢复，消除唤醒请求风暴。
  - **远程 Tailscale 自动低功耗模式与分层刷新（P1/P2）**：`getPowerAccessMode()` 依据服务端可信来源识别（不以 `192.168.x.x` 误判 LAN）；远程 Tailscale 或不确定移动端入口下，首屏缓存优先并在初始化同步后自动停用 30s/45s/5s 持续轮询，静置期间零后台请求以保障 Loon 120 秒空闲自动回收；局域网本地可见时实时流量刷新调整为 `5s`（移动端折叠卡片 `30s`）。
  - **软件更新生命周期强化（P1）**：更新重启期间 `/api/update/status` 失败自动退避（`2.5s→3.5s→5s→6s`），关闭更新弹窗自动降频至 `5s`（不中断后端升级），静默更新检查增加 30 分钟会话冷却且远程低功耗模式下不自动触发。

## v2.29.17 (2026-12-13)

- **动效质感与悬浮材质专项精修（Items 1–5）**：
  - **滚进视口单次触发 + `.played` 锁死**：网络概览 KPI、服务健康环形图、响应趋势折线图与响应耗时柱条改为通过 `IntersectionObserver`（阈值 `0.2`）在滚入可视区瞬间单次播放，播完永久加 `.played` 锁死，绝不随 30 秒轮询重播且不冻结为空白。
  - **轻量数字计数滚动**：概览核心数字与环形图中心健康度百分比新增 `480～520ms` 顺滑减速计数（`1-(1-p)³`、零延迟、零落地回弹、`tabular-nums` 零抖动），减动效及关闭/轻量档直接写终值。
  - **底部 Dock 微弹簧 + 纯 CSS 扩散反馈**：手机底部 4 个主 Tab 升级 `260ms` 克制微弹簧点按（`dockTapSpring`）与纯 CSS `::after` 轻扩散波纹（零 JS DOM 创建与零内联样式）。
  - **统一弹簧缓动曲线与方向感切页**：新增 `--ease-spring` 与 `--ease-smooth` Token（响应耗时柱条同步升级微弹簧生长）；4 个主 Tab 按索引顺序提供极轻方向感横移（`±12px / 200ms`）。
  - **悬浮导航轻毛玻璃材质**：顶部栏与手机底部导航栏升级 `blur(12px) saturate(135%)` 轻毛玻璃与极细描边，内容卡片保持纯实色，底部实色延伸裙边完整保留以防漏字。

## v2.29.16 (2026-12-13)

- **「在线终端」极简静态状态展示精修**：
  - **纯静态三元素卡片**：仅保留「设备分类图标 + 设备原名 + 在线/离线状态点」，移除卡片上的延迟、IP、MAC、检测来源与重复状态文字；卡片改为静态 `<div>`（取消点击弹窗、长按菜单、悬停浮起、点击缩放与 Halo 动效），保留顶部管理、刷新、折叠功能与原地 DOM 增量更新。
  - **更紧凑的手机与 PC 布局**：手机端保持固定 4 列等宽（`repeat(4, minmax(0, 1fr))`，卡高 `62px → 54px`、间距 `6px`、圆角 `8px`、图标底板 `24×24px`、名称 `11px/500` 单行省略、右上角 `5px` 点，320px～430px 零溢出）；PC 端保持容器自适应优先 5～6 列（卡高 `50px → 44px`、间距 `8px`）。
  - **轻量无负担视觉层次**：弱化卡片内边框与在线绿框，顶栏数量统计去边框改为「绿点 + `11/15`」轻量形式，手机端底部离线折叠栏改为无边框轻量文字行（「灰点 + N 台离线设备 + 展开箭头」）并继续记忆用户展开状态。

## v2.29.15 (2026-12-13)

- 修复手机端选择「小图标」时因 `#devicesHost .card-grid` ID 选择器权重高于 `body[data-card-size="sm"] .card-grid` 仍停留在 2 列的问题，补齐选择器权重使手机端小图标一行准确显示 3 个设备（其余样式保持不变）。

## v2.29.14 (2026-12-13)

- **PC 端大/中/小图标三模式视觉与容器查询重构**：
  - **大图标（展示模式）**：容器宽度 `>=600px` 优先 3 列，卡高 `240px`、圆角 `14px`、间距 `16px`、图片容器 `144×112px`、标题 `17px/600`，正常状态展示绿色圆点与「在线」文字。
  - **中图标（默认模式）**：容器自适应 `3 → 4 → 5 → 6` 列（常规桌面均衡 `3×2`，1920px `6×1`），卡高 `192px`、圆角 `12px`、间距 `12px`、图片容器 `112×88px`、标题 `15px/600`。
  - **小图标（高密度模式）**：容器 `>=840px` 即实现 6 列满行（解决约 `910px` 内容区 6 台设备 `5+1` 孤立行，窄屏自动降级 5→4→3 列零横向滚动），卡高 `146px`、圆角 `10px`、间距 `10px`、图片容器 `76×56px`、标题 `13px/600`、精简 IP 展示并保留悬停完整地址与详情入口。
- **统一设备图片光学比例与深浅色投影**：新增预定义 CSS 缩放补偿类（`dev-photo-scale-90 / 100 / 110 / 120` + `--photo-scale` 变量，零内联样式、保持 `object-fit: contain` 原比例），均衡竖向与宽体硬件视觉大小，深浅主题分别适配柔和自然投影。
- **三段式尺寸切换与零重建性能**：将工具栏下拉菜单升级为紧凑三段式控件（`#cardSizeSeg`：大 / 中 / 小），统一顶栏按钮视觉高度与热区；`cardSizeMode` 脱离 `lastDevicesRenderSig`，切换尺寸纯 CSS 生效零 DOM 重建。
- **卡片结构与分级 Halo 动效**：移除底部生硬横分割线并降低 IP 栏权重；标准档保留克制边框高亮与轻阴影，增强档仅在悬停/点击时展示短暂蓝紫渐变流光，新增状态由异常恢复在线时的一次性绿色光效（`halo-recovered`），完整兼容 `prefers-reduced-motion` 与手机端原布局。

## v2.29.13 (2026-12-12)

> **独立交叉审计 39 项全量安全、一致性与稳定性专项加固**（基于 `v2.29.12` 完整保留桌面小图标修复，对 GPT 交叉审计报告 5 项 P0、28 项 P1、6 项 P2 逐项源码复核并落盘修复，零第三方依赖、严格 CSP 零内联样式、完全兼容旧版 `devices.json` / `config.json`）

### 1. P0 级数据安全、供应链与脱敏加固（P0-01 ～ P0-05）
- **设备编辑跨端三方合并防覆盖（P0-01）**：打开编辑弹窗时快照原始设备对象与基准版本号；后台轮询不覆写正在编辑表单的基线；提交时通过 `mergeDeviceEdit()` 执行字段级三方合并（独立字段无损合并、同字段冲突保留本地输入弹窗提示、远端已删除保护）。
- **全配置表单严格乐观锁（P0-02）**：站点、通知、代理出口、探测目标、在线终端 5 类配置编辑表单各自锁定打开时的 `configRevision`；服务端对 Web 配置写入强制校验 `expectedConfigRevision`，冲突（409）时不覆盖本地输入并提供一键「载入最新」。
- **多标签页隔离离线草稿（P0-03）**：引入每页 `sessionStorage` 唯一 `TAB_INSTANCE_ID` 与独立 `OWN_DRAFT_KEY`（受控索引上限 5 份），自动迁移旧版单一 `DRAFT_KEY`；单页同步成功仅清理本页草稿，启动自动发现其他标签页残留草稿并提供手动恢复入口。
- **在线升级独立多提供方共识与固定摘要（P0-04）**：`scripts/self-update.sh` 与 `install.sh` 支持 Tier 0 宿主机 root 固定摘要 (`/etc/homelab-portal/pinned-manifest.sha256` / `--pinned-manifest-sha256`)、Tier 1 官方 GitHub、Tier 2 独立提供方无冲突一致共识（`cdn.jsdelivr.net` 与 `fastly.jsdelivr.net` 合并为 1 票 `jsdelivr`，重复镜像去重，任意冲突/平票即返回 `manifest_conflict` 中止）。
- **控制器 URL 凭据拦截与 IPv6 统一脱敏（P0-05 / P1-28）**：提取公共 `redact_url_userinfo()` 完整保留 IPv6 `[host]` 方括号并安全处理畸形 URL；Web 写入禁止 `controllerUrl` 内嵌 `user:pass@`，旧配置启动自动剥离不泄露至 `/api/config`、`/api/status`、`/api/config/export`；`clearProxyAuth` 仅清除认证保留原主机与端口。

### 2. 一致性、存储恢复、并发与终端探测（P1-01 ～ P1-14、P1-25、P1-27）
- **请求乱序、导入互斥与紧凑导出（P1-01 ～ P1-03）**：引入 `devicesGetSeq`/`lastConfirmedWriteSeq`/`lastConfirmedWriteRev` 拒绝晚到的旧 `GET`，`inflightSubmitSeq` 去重；导入与备份恢复通过 `enqueueExclusiveDeviceReplace()` 串行互斥；导出改用紧凑 JSON 避免突破 512 KiB 限制，400/超限阻断无意义自动重试。
- **备份只读恢复与坏配置归一化（P1-04 / P1-05）**：主 `devices.json` 损坏但备份有效且磁盘回写失败时，内存保留恢复数据并进入显式 `storageReadOnly` 只读保护（写入返回 503），不退回空列表或示例；旧 `probe` 坏参数在读取与落盘前通过 `normalize_probe_config()` 归一化。
- **在线终端四重精度与无损编辑加固（P1-06 ～ P1-10 / P1-27）**：Web 写入严格校验（精确到 1-based 行号）并保留原有 `id`/`site`/`graceSec`；自动 ID 预占已存在 ID 消除碰撞；新增 `is_ip_mac_conflict()` 拦截 DHCP IP 易主误判在线；移除 `PERMANENT` 与 `/proc/net/arp 0x2` 自动续期，仅 `REACHABLE` 确认为活体 ARP；同 ID 换绑清除旧历史；纯 MAC 未发现 IP 时如实展示 `unobserved`（「未观测 / 未发现地址」），`pingAvailable` 未触发前保持 `None`。
- **探测修订栅栏、线程启动兜底、代理切换与 UTF-8 口令（P1-11 ～ P1-14 / P1-25）**：`ProbeEngine` 新增 `_min_revision` 栅栏防止保存后延迟旧快照覆盖新状态；全后端 9 处线程启动加 `try/except` 防锁/标志永卡；代理端点切换立即清旧状态并在 `finally` 后触发重采；非 ASCII 管理员口令通过 `X-Portal-Token-B64` UTF-8 Base64 传输（拒收双头歧义）；`portal/tailscale.py` 异常路径显式关闭 UDP/Unix 套接字。

### 3. 安装/升级/回滚、Service Worker、UI 与性能（P1-15 ～ P1-24、P1-26、P2-01 ～ P2-06）
- **升级安全与特权隔离（P1-15 ～ P1-20 / P1-26）**：`install.sh` 正式版默认 `REQUIRE_VERIFIED=1`；高权限升级状态/日志迁至 root 独占写入的 `update-state/` (`0750 root:homelab-portal`)；`systemctl stop` 后若备份失败自动重启并健康校验旧服务；精确区分 `first_install_failed` / `rolled_back_stopped` / 已验健康 `rolled_back`；引入共享 `UPDATE_DEADLINE_EPOCH` 与 `TERM/INT` 回滚 trap；`systemctl show` 单数属性检测排队任务与单元存在性，前端升级轮询强制校验匹配 `taskId` + `state=done` + `outcome=succeeded` + `/api/health` 目标版本；消除 `pipefail + grep -q` SIGPIPE。
- **SW 版本门禁与前端交互/零内联样式（P1-21 ～ P1-24 / P2-01 ～ P2-06）**：静态响应附带 `X-Portal-Version`，`sw.js` 校验版本与 MIME 且单超时覆盖响应头+完整响应体、限制可选图总预算；延迟条点击实时按 ID 取最新设备、断网/详情弹窗同步在线终端状态、编辑 Google 目标后自动降级不再劫持；趋势图按扣除 padding 后的内容区宽防抖重绘、折叠/隐藏态跳过冗余渲染与直测；替换静态内联样式为原生 `<progress>` 与语义类（空闲态页面 `[style]` 节点为 `0`）；CI 接入 Node/Bash 行为测试与 `SHA256SUMS` 校验，24 小时统计测试解除实时线程竞态。

## v2.29.12 (2026-12-12)

- **修复桌面端「小图标」模式卡片右侧溢出**：将 `.u-card` 网格列改为 `minmax(0, 1fr) auto` 并将 `.u-card-thumb` 从写死 `width: 164px` 改为 `width: 100%; max-width: 164px`（小图标模式 `max-width: 100%`），同时为小图标标题与元信息增加单行省略并微调操作按钮尺寸，彻底解决右侧 `...`、设备名及 `↗` 贴边偏移问题。

## v2.29.11 (2026-12-12)

- **修复 PC 端「响应趋势」折线图宽屏无法自适应问题**：不再写死 `viewBox="0 0 520 166"` 与 `max-height: 215px`，改为读取 `#ovTrendHost` 实际容器宽度动态绘制 1:1 比例 SVG（同时接入 `ResizeObserver` 与窗口缩放监听，拖拽浏览器或收起/展开左侧栏均实时撑满整张卡片，宽屏自动增加时间轴刻度并改用 `pathLength="100"` 防止长曲线裁切）。
- **修复 PC 端「响应耗时」默认加载后不显示进度条问题**：将 `.mob-collapsed * { animation-play-state: paused }` 严格限定在移动端媒体查询（`max-width: 959px`）内，并禁止 `.offscreen-paused` 将 `.bar-grow-anim` / `.chart-line-anim` 冻结在 `scaleX(0)` / 隐藏态，彻底消除首次打开页面柱状图进度条空白的 Bug。

## v2.29.10 (2026-12-12)

- 取消顶部工具栏的 `Tailscale ↗` 快捷外链入口并清理对应冗余样式（保留左侧 Internet 面板中的 Tailscale 状态与入口）。

## v2.29.9 (2026-12-12)

- **「在线终端」专项 UI/UX 精修（纯前端优化，不改探测与 API 逻辑）**：
  - **PC 端布局**：采用 CSS Container Query 自适应 3～6 列横向紧凑卡片（常规桌面优先 5 列），卡片高 50px、圆角 8px、间距 8px；取消大面积绿色边框，改为中性表面与细边框，仅以 6px 静态绿点与低饱和度分类图标色表达在线状态；头部同时显示在线与离线数量。
  - **手机端布局**：采用独立固定 4 列垂直微卡片网格（`repeat(4, minmax(0, 1fr))`），卡片高 60～62px、间距 5～6px、圆角 8px，顶部居中 14px 图标 + 右上角 5px 静态状态点 + 省略设备名 + 底部仅展示延迟（隐藏检测来源与 IP）；在 320px～430px 全宽度下严格等宽无溢出。
  - **离线设备收纳与工具栏精简**：PC 端默认展示全部（在线优先）；手机端默认仅展在线设备，离线设备收纳至底部可展开区（「X 台离线设备」）并持久化记忆展开状态；手机端顶部精简为标题、`在线/总数`、刷新、更多菜单（收纳管理入口）和折叠按钮。
  - **图标系统、详情弹窗与原地更新**：新增 14 类低饱和度语义设备图标（手机/平板/电脑/电视/音箱/插座/开关/照明/空调/净化器/扫地机器人/洗衣机/传感器/家居）；点击任意终端卡片可查看完整名称、IP/MAC 一键复制及检测详情；刷新时原地增量更新 DOM，零重建、零滚动跳动、完整遵循动画等级与 `prefers-reduced-motion`。

## v2.29.8 (2026-12-12)

- 左侧 Internet「响应耗时」中的 Google 目标改为由**当前访问设备网络直测** `https://www.google.com/generate_204`（不降低服务端 SSRF 策略）：连 OpenWrt 代理或手机代理时实时显示绿色延迟，直连国内网络时简洁显示「不可达 / 超时」，切网/切回前台自动重测，点击 Google 图标可手动即刻重测。

## v2.29.7 (2026-12-12)

- **「在线终端」新增单设备多 IP / 多 MAC 跨网段漫游探测**：
  - 支持在单台终端的 IP 与 MAC 栏用逗号填写多个候选地址（如同时覆盖主路由器 `192.168.31.x` 与 OpenWrt `192.168.10.x`，以及 iOS 私有无线地址在不同 SSID 下的多个 MAC）。
  - 任意一个网段探测在线即判定该终端在线，卡片副标题自动显示当前活跃网段（如 `TCP · 10.189` / `ARP · 31.71`），一眼区分连在哪个路由器下。
  - 「一键批量导入」新增按名称或 MAC 自动合并新 IP/MAC 到已有条目，不再重复新增行。

## v2.29.6 (2026-12-12)

- **修复「在线终端」全员离线问题**：`portal/presence.py` 升级为免 root 四层并行探测引擎：
  1. 免特权 UDP ARP 唤醒（Port 9）+ 小米/米家 MiIO 发现探测（UDP 54321），无需 `CAP_NET_RAW` 即可触发 Linux 内核主动解析同网段所有设备的 L2 ARP，并直接识别米家插座、开关、吸顶灯、音箱、净化器与扫地机器人。
  2. 免特权非阻塞多路复用 TCP SYN/RST 探测（按分类智能探测 iPhone/iPad `62078`、Windows `445/135`、电视 `6095/8008`、家电 `80/55443/6444`），端口开放（SYN+ACK）或收到主机主动返回的 TCP RST（`ECONNREFUSED`）均确认在线，支持跨 Tailscale 子网探测（如远端电脑）。
  3. 显式查找 `/usr/sbin/ip`、`/sbin/ip` 解析 `ip neigh`（含 `/proc/net/arp` 兜底）并精准识别新近 ARP 应答。
  4. 显式路径 ICMP `ping` 兜底并自动感知非 root 权限受限，避免因 `ping` 无权限拖慢探测或导致全员误判离线。
- **美化「在线终端」UniFi 商业级排版**：
  - 将零散不等宽胶囊改为规整响应式等宽网格微卡片（手机端双列与上方设备卡片完美对齐，桌面端自适应多列）。
  - 为每台终端自动匹配线性分类图标（电脑 / 电视 / 手机平板 / 音箱 / 插座 / 开关 / 灯具 / 家电），在线卡片采用洁白面板 + 翠绿状态光点 + 协议/延迟次级标签，离线卡片采用柔和浅灰低干扰层级，在线终端优先置顶。
  - 点击头部在线人数胶囊可一键切换「仅看在线 / 显示全部」。

## v2.29.5 (2026-12-12)

- `install.sh` 新增增量本地 SHA-256 复用：当已通过官方源或多源交叉校验获取 `SHA256SUMS` 时，自动将旧版本目录中 SHA-256 完全一致的未变更文件（设备图片、品牌图标与未改动的源码）直接本地复用，升级时仅需跨网下载少量变更文件，大幅缩短耗时并避免国内宽带突发并发触发 CDN 限流或冷缓存超时。
- `install.sh` 在已持有可信 `SHA256SUMS` 清单时新增 `gh-proxy.com` 作为独立备份下载通道，下载改为 2 并发、单文件实时 `sha256sum` 校验、异常自动切换下一镜像及双轮重试（`--retry-connrefused`）。
- 完整包含 `v2.29.4` 对 `triggerCssFlash()` `DOMException` 导致顶栏误报红点「离线缓存」的根因修复，从 `v2.29.3` 可直接网页一键升级至 `v2.29.5`。

## v2.29.4 (2026-12-12)

- 彻底修复同步成功后顶栏误报红点「离线缓存」的根因：`triggerCssFlash()` 原使用 `el.dataset["bound_halo-sync-ok"]` 触发 HTML `DOMStringMap` 连字符键名 `DOMException: SyntaxError`，异常冒泡进 `loadDevicesFromServer()` 的 `catch` 分支导致同步成功被误判为离线缓存；现改用 `WeakMap` + `Set` 安全记录动画事件绑定并新增严格回归测试。

## v2.29.3 (2026-12-12)

- 优化网页一键升级在国内宽带环境下的可用性（零降低安全等级）：`scripts/self-update.sh` 优先直连官方 GitHub 拉取 `SHA256SUMS`，直连超时时自动切换至**多源独立交叉校验**（`cdn.jsdelivr.net`、`fastly.jsdelivr.net`、`gh-proxy.com` 至少 2 个独立源字节级完全一致才采信清单，杜绝单一镜像篡改风险），`install.sh` 同步支持经由 jsDelivr 加速下载并逐一核验 SHA-256。

## v2.29.2 (2026-12-12)

- 优化左侧 Internet「响应耗时」异常展示：将 `blocked_by_public_policy`、`TimeoutError`、`gaierror` 等内部英文错误码统一映射为简洁中文短标签（`解析异常` / `超时` / `DNS异常` / `不可达`），完整诊断原因保留在悬停提示与点击弹窗中，彻底消除窄侧栏文字截断。

## v2.29.1 (2026-12-12)

- 修复服务端重启瞬间首次请求失败进入「离线缓存」红点后，服务恢复但设备版本号未变化时红点不会自动恢复绿点的问题（`/api/status` 恢复成功与保存口令后自动补拉 `/api/devices` 恢复同步状态）。
- 修复打开「设置」页时同步更新管理员口令输入栏可见状态。
- 后端 `send_json()` 显式设置 `close_connection = True`，与 `Connection: close` 严格一致，减少 HTTP/1.1 连接悬挂等待。

## v2.29.0 (2026-12-12)

> **稳定性、安全性、性能与可靠性专项升级**（逐项复核并修复 47 项源码深度审计问题 + 2 项独立复核新增发现，100% 兼容 `v2.27.0`/`v2.28.0` 现有 `config.json` / `devices.json` 数据结构）

### 1. 数据一致性与同步可靠（A01–A13）
- **连续编辑防丢与离线草稿保护（A01/A02/A08）**：引入单调 `editSeq` 串行保存队列；在途 `POST /api/devices` 期间产生新编辑时不再清草稿或覆写本地新数据，自动以服务端新版本号续传；启动首帧优先恢复 `DRAFT_KEY`，区分 `enqueueSave()`（新编辑）与 `retryExistingDraft()`（草稿重试），并修复可读不可写（`QuotaExceededError`）存储降级回退。
- **配置前置校验与多端乐观锁（A03/A07/F04）**：`validate_and_merge_config()` 在落盘前完整校验 URL、端口、CIDR、整数/浮点边界并拒绝 `bool`/`NaN`/`Inf` 及未实现的非零 `speedtest_schedule_min`；新增 `config_revision` 并发锁（冲突返回 `409 config_revision_conflict` + `latestConfig`）；非核心采集器异常初始化降级不阻断服务启动。
- **凭据安全保留与目标解绑（A06）**：站点编辑新增远端节点令牌独立输入框与清除选项，URL 不变时后端自动保留旧 `agentToken`，变更 `agentUrl` 或 `controllerUrl` 自动清空旧密钥防止凭据误发；代理地址 `proxyUrl` 仅在显式编辑或清除时覆盖凭据。
- **统一设备目标解析与渲染失效（A04/A05）**：抽离 `resolveDeviceTarget()` / `resolveLaunchUrl()` 作为桌面表格、卡片、手机列表、置顶、抽屉、长按菜单、右键菜单、全局搜索与复制动作的唯一地址来源，远程入口默认服务自动重写源站；渲染签名纳入 `editSeq`、实际 `launch.url/key`、服务列表与自定义图键，点击动态按 ID 取最新设备对象。
- **备份数值排序与导入安全提交（A09/A10/A11/A12/A13）**：备份按 `(timestamp, ms, int(revision))` 数值倒序（修复 `r10 < r9`），主文件缺失或损坏均优先从备份恢复且保留 `.corrupt` 副本；导入兼容纯数组、`{devices}` 及整包导出三种格式并在预校验全部通过、服务端确认成功后才替换内存列表；图片压缩加竞态序号与保存按钮锁；`copyText()` 返回真实布尔状态且连点不丢原按钮文本；保存设备完整保留 `assetKey`、服务 `id`/`icon` 并对残缺服务行标红阻断。

### 2. 安全纵深加固（C01–C06）
- **凭据零外泄与环境变量隔离（C01/C02）**：`/api/status`、`/api/config`、`/api/config/export` 不再返回原始 `barkUrl` / `webhookUrl`（仅返回 `barkConfigured` / `webhookConfigured`）；`PORTAL_ADMIN_TOKEN` / `PORTAL_READ_ONLY` / `PORTAL_PRIVATE_ONLY` 与磁盘基线彻底分离，保存其他配置绝不将环境变量口令写回 `config.json`。
- **UTF-8 口令、结构化 Host/CSRF 与目的分级 SSRF（C03/C04/C05/C06）**：口令比较统一 UTF-8 字节 `hmac.compare_digest`；`Host` 改结构化解析并执行 `allowed_hosts` 校验；`check_same_origin()` 校验协议/主机/端口三元组，缺失 `Origin`/`Referer` 时强制校验已配置非空口令；新增 `safe_http_request()` 按 `public` / `private` / `notify` 三级策略防 DNS 重绑定、阻断云元数据与跨站重定向凭据泄露；开启 IP 隐私遮挡后，Tooltip、Toast 与按钮提示均不再暴露明文 IP。

### 3. 自更新供应链、回滚与 PWA（B01–B07）
- **强制管理员口令与 SHA-256 验签（B01/B02/B03/B04）**：网页自更新强制要求服务器配置 `PORTAL_ADMIN_TOKEN` 并拒绝浏览器传入自定义 `ghProxy`；`self-update.sh` 仅从官方 GitHub 拉取 `SHA256SUMS` 并用 Python `hashlib.sha256` 校验 `install.sh` 与全部文件；正常升级绝不触碰 `data/`，失败回滚采用移出隔离而非先 `rm -rf`，异常回滚时保留全部备份并如实回报 `succeeded` / `not_switched` / `rolled_back` / `rollback_failed`；自更新服务设置 `TimeoutStartSec=300`、精确识别 `activating`/`deactivating` 互斥并采用 16KB 尾部日志读取；前端串行轮询并验证 `taskId` 与 `/api/health` 版本一致后再刷新。
- **Service Worker 严格版本隔离与 PWA 状态提示（B05/B06/B07）**：拆分核心壳（原子安装）与可选图标（`Promise.allSettled` 最佳努力）；全程限定 `caches.open(CACHE_VERSION)` 杜绝跨版本混用；图片命中缓存零冗余回源；不遮盖 401/403，5xx 优雅降级至同版缓存；设置页明确展示当前上下文的 PWA/SW 实际状态与 Tailscale Serve HTTPS 建议。

### 4. 性能、并发与移动端省电（D01–D08、E01–E09、F01–F03）
- **按需客户端探测与统一生命周期（D01/D02/D03/D05）**：移除首页周期性客户端整组设备 `no-cors` 探测（改为进入「诊断」页或切换地址偏好时按需触发，并发 ≤ 2、60s TTL、HEAD 优先）；移动端折叠态流量轮询降至 30s，消除启动重复 `/api/internet` 请求与隐藏模块轮询；`fetchJsonWithTimeout` 将超时覆盖至响应体读取与 JSON 解析；统一 `suspendBackgroundTasks()` / `resumeForegroundTasks()` 并支持 iOS Safari BFCache `pageshow`。
- **测速/GeoIP/渲染与动效收口（D04/D06/D07/D08/F01–F03）**：测速改为串行 `setTimeout` + 90s 上限 + 保留上次结果同时展示本次错误；GeoIP 失败不延长旧缓存有效期（60s 退避）；移动端默认 `standard` 动效（不自动落盘），健康条预建 48 槽 + 单事件委托，移除 5 处死 CSS/重复规则并拆分 `bindEvents()` 与 `renderInternetSidebar()`；修复隐藏置顶区后重新弹出问题。
- **后端并发与采集正确性（E01–E09）**：`ProbeEngine` 引入代际栅栏（`generation`）防旧探测污染新修订并支持 `/api/status` 非阻塞快速返回；按域独立强刷节流（`status`/`internet`/`proxy`/`presence`）；远端采集失败保留旧值并诚实标记 `ok=false, stale=true`，`remote-agent.py` 真并发采集 IPv4/IPv6；Internet 健康历史按 24 小时滚动淘汰并聚合为真实 48×30 分钟时间桶 `bins48`；服务端并发信号量前置到线程创建前（满载直接返回 503 不启线程），通知改有界队列（max 64）+ 单工作线程；SOCKS5 实现 `_recv_exact` 完整处理 TCP 短读；趋势与健康落盘移出主锁改由独立 `_io_lock` 执行。

### 5. 在线终端模块加固
- 为「在线终端（`portal/presence.py`）」补齐代际栅栏（`generation`）与 `expectedConfigRevision` 乐观锁防并发回写，并优化旧版布局升级后 `presence` 默认位于「全部设备」之后。

## v2.28.0 (2026-12-12)

- 新增轻量「在线终端（LAN Presence）」功能（`portal/presence.py` + 首页紧凑状态胶囊条）：支持监测局域网电视、智能家居、手机/平板等非 Web 设备的在线/离线状态（Linux ARP 邻居表 `ip neigh` + 限流 Ping 双重探测、MAC 跨 DHCP 追踪、休眠宽容防抖、独立于核心设备不污染服务健康度）。
- 内置「在线终端管理」与**一键批量粘贴导入**（支持粘贴 JSON 或 `名称 IP MAC` 多行文本直接写入本地 `config.json`）。

## v2.27.0 (2026-12-12)

- 设备页新增「大图标 / 中图标 / 小图标」三档尺寸切换菜单（桌面端工具栏弹出菜单 + 移动端显示设置面板），自动记忆用户偏好：大图标展示更大硬件细节，中图标保持经典均衡布局，小图标支持高密度紧凑网格（桌面单行 6 台 / 手机 3 列 2 行）。

## v2.26.10 (2026-12-12)

- 修复页面首屏加载竞态导致「代理出口」模块不显示的 Bug：此前启动时在 `/api/status` 返回配置前就提前调用 `fetchProxyEgress()`，误判为未启用并隐藏模块；现改为在配置就绪后立即自动触发检测与展示。

## v2.26.9 (2026-12-12)

- 精修群晖 DS220+ 与兄弟 DCP-1519 透明抠图细节：彻底清除底部脚垫下残留的浅灰反光条与机身左下角地板阴影白边，同步更新 `?v=2269` 刷新浏览器旧图缓存。

## v2.26.8 (2026-12-12)

- 为 5 张原白底设备 WebP 原图（中兴 AX3000、兄弟 DCP-1519、飞牛 OECT、京东云 AX1800 Pro、群晖 DS220+）无损提取真正透明背景通道（保留原确认设备产品图，不替换素材），取消暗色模式 `mix-blend-mode: multiply` 变灰/变淡问题；6 台黑/白硬件在暗色卡片上均清晰立体、零白底融合。

## v2.26.7 (2026-12-12)

- 统一代理出口 IP 字号至 `14px`，完整展示 IPv4 不再截断，与侧栏其他字段视觉协调。
- 优化暗色模式设备产品图融合：移除刺眼的亮白矩形底座，改为向卡片底色自然羽化消失的柔和径向聚光背光 + 正片叠底融合，兼顾黑/白硬件辨识度与暗色一体感。

## v2.26.6 (2026-12-12)

- 重绘「响应趋势」折线图：改用等距真实采样 X 轴（彻底消除夜间长时间未访问导致采样挤在左侧、右侧拖大段直线的问题）、单调三次样条平滑曲线（零过冲且严格经过每个真实采样点）、整洁取整 Y 轴刻度与浅色悬浮 Tooltip。

## v2.26.5 (2026-12-11)

- 修复 iOS Safari / PWA 滚动时底部 Dock 导航栏下方漏出页面文字的问题（新增 140px 纯色底部遮挡裙边与 GPU 固定层，同步补齐顶部导航栏遮挡裙边防图标裁切）。

## v2.26.4 (2026-12-11)

- 精简概览区 2×2 核心指标面板与「服务健康」模块整体篇幅（移动端圆环改为左环右数紧凑横排，高度压缩约 40%）。
- 服务健康圆环内部仅保留居中百分比，移除重复的 `6 / 6` 副标题。

## v2.26.3 (2026-12-11)

- 修复 iOS Safari 下所有设备卡片及顶部网络卡在流光高亮时四角变成直角的问题：改用原生 `background-clip: padding-box, border-box` 渲染旋转渐变边框，四角严格贴合圆角且保留外柔光。
- 修复在线升级与测速进度条流光方向反向往左走的问题，修正为自左向右正向流动。

## v2.26.2 (2026-12-11)

- 修复站点筛选标签（如「全部 (6)」）选中时出现生硬直角方框的问题：桌面端恢复清爽 UniFi 底部渐变动效下划线，移动端保持柔和圆角胶囊无硬边框。

## v2.26.1 (2026-12-11)

- 优化服务健康环形图高光质感：将原先突兀的纯色实心绿段替换为与圆环严丝合缝的羽化玻璃光泽扫光（无硬边、无突出线帽，仅在绿色健康区段内柔滑流动）。

## v2.26.0 (2026-12-11)

- **Light Halo 2.0 可感知动态效果升级（100% iOS Safari / PWA GPU 兼容）**：
  - 顶部网络摘要卡片升级为 2px 完整边缘旋转流光边框（蓝 `#438EFF` → 紫 `#B08BFF` → 青 `#41D6E7`，5s 周期，增强持续、标准首轮、轻量/关闭静置），手机端网速数值同步接入 Halo 变化柔光。
  - 六台设备卡片新增首次入场交错动画（每张 60ms 错峰 + 缩放 + 单次流光扫过，轮询绝不重复播放），桌面悬停与移动端选中/点击流光全部改用双层 GPU 旋转方案，摆脱 `@property`/`mask-composite` 兼容性限制。
  - 服务健康环形图新增仅限真实绿色健康区段内流动的遮罩高光光轨（绝不遮盖红/灰区段）；响应趋势最新点新增 2.8s 柔和呼吸光晕；响应耗时柱状图改用就地平滑过渡与同色渐变；网络拓扑补齐绿色 LAN / 蓝色 TS Direct / 橙色 DERP / 紫色 SOCKS5 流动光点并在切离拓扑页时自动暂停；新装默认 `enhanced` 档位且保留用户既有设置。

## v2.25.1 (2026-12-11)

- 修复移动端与桌面端设备卡片 Light Halo 流光边框被遮挡/不可见问题：移除触控端强制隐藏规则，补齐选中态与轻触 650ms 流光扫过反馈，消除 iOS 点击后残留纯蓝硬边框。
- 为手机端顶部网络摘要卡片与选中站点标签增加精致 Light Halo 顶部流光细线与柔光点缀；修复移动端默认 `standard` 动效档位下拓扑已确认活跃光点被隐藏的问题。

## v2.25.0 (2026-12-11)

- **Light Halo 浅色高级光效升级**（纯 CSS + 展示层微动效，零业务/后端逻辑变更）：
  - 设备卡片桌面悬停新增蓝/紫/青 1.5px 渐变动效流光边框与柔和外光晕（移出 300ms 自然消散，静止零发光，移动端仅保留轻触反馈）。
  - Internet 实时速率变化柔光提示、终端光点与渐变面积填充；健康环形图首次 720ms 绘制瞬态高光后静置；响应趋势最新采样点与拓扑已确认活跃光轨（2800ms）微光强化。
  - 全局搜索框聚焦蓝紫渐变边框与柔光、主按钮悬停光泽、侧栏/底栏选中淡蓝光晕、测速真实运行期 Halo 环形进度光轨与同步成功短暂绿光提示，全面兼容 `prefers-reduced-motion` 与无遮罩降级。

## v2.24.0 (2026-12-11)

- 服务端增强稳定性：新增 `SIGTERM` 优雅退出自动落盘探测趋势与 Internet Health 历史，提升 HTTP 连接队列至 64，静默捕获客户端中途断连异常。
- 前端增强健壮性：封装 `localStorage`/`sessionStorage` 内存降级保护（兼容 Safari 无痕模式），修复切回前台后轮询间隔重置问题，新增服务端断联自动重连与一键重试条。
- 页面 UI 细节精修：升级 6 格结构化冷启动骨架屏、移动端抽屉/弹窗防穿透滚动（`overscroll-behavior`）与下滑手势关闭、深色模式径向硬件底座微光、图片异步解码及统一 `:focus-visible` 焦点环。

## v2.23.0 (2026-12-11)

- 服务端新增标准库 Gzip 压缩（带 mtime 内存缓存）、`ETag / 304` 协商缓存与静态图片 `max-age=86400`，5G 远程首次传输体积减少约 77%。
- 探针升级为 Stale-While-Revalidate 异步后台刷新，`/api/status` 不再因离线设备阻塞；手机端未展开详情时流量轮询放宽至 9s 省电省流。
- 清理死函数、268 行历史失效 CSS 及顶栏/关于页硬编码旧版本号占位，并使 `frontendPollSec` 服务端配置生效。

## v2.22.4 (2026-12-11)

- 优化手机端远程接入网络卡片：改用本地 Tailscale 图标 +「远程接入 / 嘉森 · 中国移动 600M」与右侧精简链路状态（如 `TS 直连`），消除重复文案与截断。

## v2.22.3 (2026-12-11)

- 修复「自定义首页模块布局」调整顺序保存后不生效的问题（支持重排首页各顶层模块与双列图表顺序）。
- 修复手机端兄弟 DCP-1519 打印机图片因桌面端高优先级规则导致与设备名称重叠的问题。

## v2.22.2 (2026-12-11)

- 修复左侧 Internet 实时速率动画结束时单位 `Kbps/Mbps` 变大并与上传数字重叠的问题。

## v2.22.1 (2026-12-11)

### 手机端 2×3 紧凑设备卡片网格与地址/顶栏专项优化
- **首屏优先完整展示 6 台设备**：新增移动端专用 CSS 变量（`12px` 页边距、`10px` 网格间距、`170px` 紧凑卡片高度、`68px` 产品图区、`50px` 顶栏、`54px` 底栏），移动端设备网格置顶、网络摘要与概览顺排下方，覆盖 `375×812` 至 `430×932` 首屏展示全部 6 台设备。
- **长 IP 省略号与右侧箭头锁定**：修正卡片地址按钮由 `inline-flex` 改为 `block` + `min-width: 0` + `text-overflow: ellipsis` + `tabular-nums`，彻底解决长地址末尾数字被静默裁切问题，右侧访问箭头固定 `flex-shrink: 0`。
- **顶栏防蓝影透底与交互精简**：移动端顶栏与底栏改为实色背景避免滚动透出蓝色按钮残影；“显示”按钮视觉精简为滑块图标并保证全部移动端按钮具备 `>= 44×44px` 触控热区，底部安全区 `env(safe-area-inset-bottom)` 独立计算不叠加。

## v2.22.0 (2026-12-11)

### UniFi 旗舰级视觉品质全面升级（12 项精修 + 响应趋势真时间轴大指标）
- **设备产品图 +28% 放大与组合悬停动效**：桌面端设备卡片展示区扩充至 `164×104px`（产品图 `100px`），卡片高度保持紧凑 `188px`，按硬件轮廓做光学比例平衡（含中兴 AX3000 视觉平衡）；桌面端悬停平滑上移 `2px`、产品图缩放 `1.05×`、边框/标题/访问箭头同步高亮，点击 `scale(0.985)` 即时触发访问。
- **冷灰商业浅色系统与独立旗舰深色系统**：浅色统一 `#F4F6F9` 背景 / `#FFFFFF` 扁平主面板 / `#E1E5EB` 1px 细边框 / `#006FFF` 品牌蓝；深色独立精调 `#11151B` 背景 / `#1B2028` 面板 / `#2B3440` 边框 / `#58A4FF` 品牌蓝，6 台硬件统一采用低眩光冷银展台（`#E4E9F0`），黑色轮廓与白色机身兼顾清晰度。
- **响应趋势大号主指标与真实时间戳比例横轴**：将最新 TCP / HTTP 延迟升级为左侧 `28px / 500` + `11px ms` 独立大数字指标；折线图横轴改为按真实时间戳比例分布并自动高亮最新采样点，悬停十字线精准吸附最近采样点。
- **KPI 精简与服务健康环形图精修**：连续 4 列 KPI 条升级 `34px / 500` 等宽数字，置顶为 0 自动隐藏冗余副文案、正常时简化为「无异常」；服务健康环形图精修为 `142px` / `36px` 中心数字与无分割线底部三列图例。
- **实时网速、顶栏、拓扑与全终端适配**：左侧网速数字升级 `27px / 550` 与 `64px` 曲线区；顶栏三区严格居中；拓扑升级 `20px` 点阵画布与 `2700ms` 节制流动；全面适配 `1920×1080` / `2560×1440` 宽屏 6 列单行与 iPhone 移动端 `44×44px` 触控热区。

## v2.21.0 (2026-12-11)

### 静态资源全面本地化与严格固定映射（asset-map.json）
- **6 台硬件产品图严格本地化（WebP）**：整合 `devices/` 正式产品图（`xiaomi-be6500-pro.webp`、黑色单机 `fnos-oect.webp`、`jdcloud-ax1800-pro.webp`、`zte-ax3000.webp`、`synology-ds220-plus.webp`、新版高清正面 `brother-dcp-1519.webp`），移除旧版 PNG 素材与模糊猜图逻辑。
- **9 大品牌与运营商 Logo 统一本地化**：在 `brands/` 中集成阿里 DNS、Google、Cloudflare、Microsoft、中国移动、中国联通、中国电信、Tailscale（浅色/深色双版）与 Speedtest（浅色/深色双版）全部本地图标，并在顶栏与左侧 Internet 面板统一引用，零外部热链/CDN/favicon API。
- **全视图统一与精确兜底**：按 `html/asset-map.json` 建立单一映射源，设备卡片、设备列表、常用设备、详情抽屉、网络拓扑、全局搜索与移动端统一调用；未命中映射的设备按类型自动使用 `fallback/*.svg` 线性占位图标。
- **浅色/深色双主题显示优化与 MIME 补全**：所有设备图片严格保持 `object-fit: contain` 原始比例，浅色模式无框自然融合、深色模式统一浅灰圆角展台，并在静态文件服务中补充 `.webp`（`image/webp`）与 `.svg`（`image/svg+xml`）MIME 映射，同步更新 `sw.js` 与 `install.sh` 资源清单。

## v2.20.1 (2026-12-11)

### Internet 站点自动识别与侧栏再精简（第 21 项优化）
- **移除手动双站点切换控件**：彻底移除 Internet 面板顶部的手动切换条，进一步释放侧栏垂直空间与视觉噪声。
- **自动识别当前监测站点**：仅在可靠确认直连局域网网段（`locationSource === "cidr"` 且非 Tailscale/SNAT 来源）时按站点网段自动切换（如 `192.168.31.0/24`、`192.168.10.0/24` 显示嘉森，`192.168.2.0/24` 显示金叶）；Tailscale 远程、5G/4G、其他 Wi-Fi 及无法确认来源时一律默认监测本地站点（嘉森），并完整保留金叶远端数据采集能力。
- **站点并入运营商信息区**：以 `中国移动 / 嘉森 · 600M`（或 `中国联通 / 金叶 · 300M`）紧凑呈现，下方直连上传下载速率与实时流量图，无多余提示文案。

## v2.20.0 (2026-12-11)

### UniFi 商业级 UI 20 项全面精修（Less, but better）
- **硬件展示卡片与素材精修**：精准裁剪全部 6 张真实硬件透明 PNG 的多余留白，统一 `120×80px` 无框光学居中展示，卡片高度压缩约 20%；遵循「正常安静，异常醒目」原则，正常设备仅保留 7px 绿点，异常设备保留清晰状态与原因。
- **三区居中顶栏与 UniFi 下划线工具栏**：宽屏采用三区居中搜索顶栏，减少边框噪声；设备工具栏改为 UniFi 底部下划线站点切换与统一 1.75px 线性视图图标，全局文案降噪（设备 / 服务健康 / 响应趋势 / 响应耗时 / 网络信息 / 异常设备 / 无异常 / 09:25 更新）。
- **图表与 Internet 面板精修**：响应趋势折线图升级 1.5px 细线 + 垂直透明渐变面积填充；服务健康环形图放大至 138px / 7px 细线 + 三色分段 + 底部三列统计；Internet Health 精修为 9px 纤细时间轴，IP 字段标明 `公网IPv4`。
- **统一 4px 间距体系、独立深色系统与容器查询适配**：建立 `--space-1..8` 与 `--motion-*` 设计变量；独立精调深色色板（`#111418` / `#1B2026` / `#252B33` / `#303740` / `#4293FF` / `#35BF88`）与深色滚动条；引入 CSS Container Queries 按主内容区真实宽度自适应 2 / 3 / 6 列（覆盖 iPhone、平板、1440px 桌面与 1920×1080 电视宽屏）。

## v2.19.2 (2026-12-11)

### 顶栏版本号一键检测更新与历史快照精简
- **顶栏版本/更新一体化按钮**：顶栏右侧原「已同步 rXX」改为显示当前版本号（如 `v2.19.2`）；点击后立即检测新版本，若检测到更新则高亮显示 `v2.19.2 → 新版本`，再次点击或检测完毕直接弹出升级窗口一键更新（完整配置同步状态仍保留在设置页）。
- **历史快照精简**：设置页「服务端历史快照」改为仅展示最近 3 份，页面更紧凑（服务端仍保留完整备份保护）。

## v2.19.1 (2026-12-11)

### Internet 面板 UniFi 原版极简化重构
- **极简信息层级**：清理运营商提示语、冗余网络标签与测速说明文案；面板宽度调优为 `248px`，全模块统一 1px 细分割线、无堆叠独立卡片。
- **实时速率与流量图**：下载（`#1AB0CB`）与上传（`#9060D5`）改为 `24px / 500` 大数字 + `11px` 精致单位，配精细线条与极低透明度面积填充，来源精简为 `节点流量 · <网卡名>`。
- **响应耗时横向紧凑排布**：标题左「响应耗时」右「TCP」+ 设置图标；目标横向排布，仅展示 `17px` 品牌图标 + `12.5px` 等宽耗时（零胶囊边框），悬停或手机点击展示完整目标名、地址与协议详情。
- **IP/出口、Tailscale 与 Speed Test 精简**：IP 字段精简为 `IPv4 / IPv6 / 网关 / 路由器 / NAT / 节点运行`；Tailscale 运行状态上移至标题右侧并删除重复行，UDP 与端口映射正常显示简洁 `✓`（三项全支持合并表达，异常与未知保留真实状态）；Speed Test 扁平化展示标题、`Run Now`、下载、上传及最近测速时间。

## v2.19.0 (2026-12-11)

### UniFi Network 11 高保真视觉重构与三色分段环形图
- **桌面端真正三栏控制台框架**：拆分为最左 52px 独立线性图标导航轨（带悬浮提示与左侧品牌蓝指示条）+ 第二栏 236–248px 永久固定全高 Internet 面板（独立纵向滚动、无遮罩）+ 自适应主内容区。
- **硬件产品展示卡片彻底重构**：去除图片灰色方块外框，居中展示 90px（1920p 宽屏 104px）真实硬件产品素材；左上状态芯片、右上更多按钮、中部无框产品图、底部 IP 与访问箭头；1440px 桌面采用 3×2 均衡栅格，1920×1080 及以上宽屏自适应 6×1 完整单行展示。
- **连续统一 KPI 面板与 70/30 图表布局**：四项核心指标整合为单一连续统计面板（32–34px / 500 等宽数字 + 1px 细分割线）；下方采用 70% 响应趋势折线图（左）+ 30% 服务健康环形图（右）+ 全宽耗时柱状图。
- **服务健康环形图三色独立分段**：升级为真实「绿色（正常）+ 红色（异常）+ 灰色（未知/未探测）」三段色环，彻底告别单台设备异常导致整个圆环变橙的问题。
- **统一 UniFi Network 色板与大屏/移动端适配**：对齐浅色（`#F7F8FA` / `#FFFFFF` / `#E5E7EB` / `#0877ED`）与深色（`#121417` / `#1B1E23` / `#30343B`）色板，下载 `#1AB0CB` / 上传 `#9060D5`，兼容 1920×1080 电视宽屏与 iPhone 安全区。

## v2.18.0 (2026-12-11)

### 全新商业级 UI Design System 视觉重构（纯视觉层升级，零业务逻辑改动）
- **统一设计系统（70% UniFi · 20% Apple · 10% Linear）**：建立完整的浅色（`#006FFF` / `#F5F6F8` / `#FFFFFF` / `#E2E6EB`）与深色黑曜石（`#121417` / `#1B1E23` / `#262A31` / `#373D46`）CSS Design Tokens、精密 1px 细边框、克制层次微阴影与顶部高光描边。
- **全页面视觉精修**：升级 52px 磨砂全局顶栏、248px/64px 左侧固定导航与 Internet 面板（22px 遥测数字、精致滑动站点切换器与 48 格健康条）、60px 高密度设备表格行与中性产品图框、概览图表/磨砂 Tooltip、UniFi 双色点阵拓扑画布与浮层控制条、技术控制台风格诊断页、Apple 分组风格设置页以及 iOS 原生质感移动端（含 100ms/150ms/180ms/240ms/460–560ms 克制微动效）。
- **深色模式与侧栏细节修复**：修复移动端深色模式下页面底色被浅色 `:root` 覆盖的问题，以及无 ISP 图片时深色徽标底色与折叠侧栏 Tooltip 触发条件。

## v2.17.2 (2026-12-10)

### 手机端设备列表链路/延迟展示与移动端拓扑连线修复
- **手机端设备行增加连接类型与延迟**：每台设备右侧以双行紧凑遥测展示真实连接类型（`局域网` / `TS 直连` / `DERP 中继` / `Peer 中继` 等，按统一语义着色）与真实 TCP / HTTP 耗时（`tabular-nums` 等宽数字，离线缓存过期时准确显示 `过期` 与 `—`），保持单行不换行、零横向溢出。
- **修复移动端网络拓扑连线穿插错位**：为 SVG 拓扑建立独立的连线层 / 节点层 / 标签层层级顺序，并为移动端跨站点链路（如 `Portal · OECT -> 站点 · 金叶`）设计右侧独立绕行干线（带平滑圆角转弯），彻底解决跨站点蓝线直接贯穿上方站点与设备卡片的问题。

## v2.17.1 (2026-12-10)

### 升级下载多源容灾与国内网络可靠性修复
- **多源预探测与 jsDelivr CDN 容灾**：`install.sh` 与 `scripts/self-update.sh` 新增 `cdn.jsdelivr.net`、`fastly.jsdelivr.net`、`gh-proxy.org`、`gh-proxy.com`、`ghfast.top` 与直连多源自动预探测，先校验 `VERSION` 与目标版本号一致再选定最快可用镜像，彻底解决单代理超时或连接被重置导致的升级回滚问题。
- **降低并发防限流与 HTTP/1.1 稳定性**：下载并发数由 6 调整为 3，并统一启用 `--http1.1 --retry 2 --retry-delay 1`，避免公共加速节点触发连接限流（`curl (35)` / `curl (28)`）；同步为 `portal/updater.py` 版本检查增加 jsDelivr 兜底。

## v2.17.0 (2026-12-10)

### 5G 与 Loon 原生 Tailscale 远程访问兼容升级
- **入口自适应智能地址选择**：根据当前 Portal 访问入口（`Local · LAN` / `Remote · Tailscale` / `Unknown`）自动决策设备打开地址——从 Tailscale 远程入口（如 `100.x.x.x:5005` 或 `.ts.net`）打开时，自动优先选用设备独立 Tailscale 地址，无独立 Tailscale 地址的设备无缝走已获批子网路由；支持「自动 / 本地 LAN / Tailscale」一键切换（移动端右上角更多菜单与设置页均可快速切换）。
- **统一设备地址结构与后端入口识别**：`portal/security.py` 无损兼容 `lan_url`、`tailscale_url`、`preferred_url`、`access_mode` 字段与原有 `urls` 结构；`/api/status` 新增诚实的 `entry` 入口分类（仅基于真实 `Host` 与客户端 IP，绝不猜测或伪造）。
- **PWA 相对路径与全相对 API 校验**：`html/manifest.json` 改用相对 `start_url: "./"` 与 `scope: "./"`，所有内部 API 均为相对路径 `/api/...`，彻底避免 PWA 跨网络访问时锁死固定局域网 IP；现有概览与诊断区新增访问入口类型、当前 Portal 地址与自动地址策略展示。

## v2.16.2 (2026-12-10)

### 离线 / 服务端未连接时全页状态同步修复
- 修复断网或切至 5G 无法连接 Portal 服务端（`isStale = true`）时，顶部卡片与设备列表显示「服务端未连接 / 过期」，但下方网络概览 KPI、服务健康环形图与 Tailscale 状态仍残留显示绿色 `6/6`、`100%` 及 `运行中` 的状态不同步问题。
- 统一在 `isStale` 状态下将顶部网络卡片、概览摘要条、KPI 统计、健康环形图与异常设备区全部同步为「已过期 / 未连接」态，彻底消除同屏状态矛盾。

## v2.16.1 (2026-12-10)

### 全仓库代码体检安全加固与 CSP 合规修复
- **P0 写接口鉴权补齐**：为 `POST /api/update/apply`、`POST /api/internet/targets`、`POST /api/internet/speedtest` 与 `POST /api/notify/test` 统一补齐 `self._guard_write()` 校验，100% 写接口均受同源 CSRF、管理员口令与只读模式保护。
- **P1 严格 CSP 零内联样式修复**：清除 `html/index.html` 中全部 47 处被 `style-src 'self'` 拦截的内联 `style="..."` 属性，迁移至 `app.css` 语义类（彻底修复拓扑图例色条、Tooltip 定位与口令行布局）。
- **P1/P2 横竖屏防抖与全局监听合并**：`resize` 事件增加 `150ms` 防抖并同步自适应拓扑与实时流量折线图宽度；合并重复的 `visibilitychange` / `online` / `pagehide` 生命周期监听。

## v2.16.0 (2026-12-10)

### 移动端 UI/UX 最终专项精修（桌面端与 IP/出口融合模块保持不变）
- **移动端独立网络拓扑**：为 `< 960px` 独立计算紧凑单列纵向拓扑坐标，基于真实节点 `getBBox()` 执行 `fit-to-view` 使拓扑默认占满 85%–95% 宽度；新增极浅点阵网格背景、紧凑图例条、单指拖动、双指捏合缩放、双击聚焦/还原及全屏模式；清晰标注 OpenWrt 子网 `192.168.10.0/24` 逻辑归属关系。
- **移动端网络诊断升级**：四个大型步骤卡片整合为统一诊断结论栏 + 纵向步骤列表，严格区分「检测已完成」与「部分确认/受限」（服务端 6/6 正常而客户端仅部分确认时显示橙色「客户端部分确认」）；移动端设备双层探测明细改为可展开折叠列表（零横向截断），并将 `http_ok (200)` 等内部代码转换为易读中文状态（报告保留原始状态）。
- **移动端网络概览与图表精修**：四张 KPI 卡片合并为紧凑 2×2 统计面板，Tailscale 状态改用绿点+「运行中」；环形图去除右侧重复健康率字段并压缩高度；修复耗时对比「默认/降序/升序」换行问题，移动端改为双行堆叠柱状图；趋势图标题精简为「平均响应趋势」并独立展示图例与最新数值。
- **设备首页与底部导航精修**：移动端最近访问精简为最多 3 个紧凑横向标签，弱化设备缩略图底色、分隔线与最近检测时间权重；底部导航高度统一 52px + 安全区，选中浅蓝底色收敛至图标胶囊区，全局统一 `#F5F6F8` / `12px` 圆角与视觉间距规范。

## v2.15.2 (2026-12-10)

### 移动端历史快照列表「恢复」按钮溢出修复
- 修复设置页「服务端历史快照」列表在手机窄屏下因长文件名撑开容器导致右侧「恢复」按钮超出边框的问题，启用单行省略号截断与按钮 `flex-shrink: 0` 对齐。

## v2.15.1 (2026-12-10)

### Internet 面板「IP / 出口」专项 UI 融合优化
- **三合一融合为单一「IP / 出口」模块**：合并原有「IP、网关与 NAT 详情」「IPv6 / NAT / 运行时间」与「代理出口」三个独立区域，取消重复标题与嵌套折叠，提供统一标题栏（刷新 / 隐私遮挡 / 折叠，默认展开并记忆状态）。
- **上下双分组清晰层级**：第一组「本地网络」扁平展示公网 IPv4、公网 IPv6、网关 IP、主路由器、NAT 特征与运行时间（右侧标注采集节点）；中间 `1px #E5E7EB` 细分隔线；第二组「代理出口」采用 `#F5F6F8` 浅灰信息块突出 `22px / 700` 大号出口 IP 与国旗/国家/城市 + 一键复制按钮，「服务商」与「ASN」拆分为独立两行避免窄侧栏截断，底部保留 GeoIP 说明。
- **清理冗余结构与无效样式**：移除被替代的旧 DOM 结构及旧 CSS 类，桌面 248px 侧栏与移动端详情面板共用同一套 UniFi 设计语言与深浅色变量。

## v2.15.0 (2026-12-10)

### 代理出口检测轻量化改造（PassWall / 单节点默认直测模式）
- **默认客户端公网出口检测模式**：由客户端浏览器直接通过 HTTPS 请求 `api.ipify.org`（5 秒超时，不经过 Service Worker，绝不以服务端公网 IP 代替），获取实际公网 IPv4 后调用后端 `/api/geoip?ip=...` 复用 24 小时 GeoIP 缓存（`ipwho.is` + `ipinfo.io` 备用），无需 OpenWrt 开放控制器或 SOCKS5 端口。
- **固定节点 IP 匹配与隔离缓存**：支持选填自建 VPS 固定出口 IP，精确区分「固定节点 IP 匹配」「出口 IP 不匹配」「客户端公网出口」与「数据过期」；各客户端检测结果独立保存在本地，互不覆盖。
- **精简设置与智能自动刷新**：设置页默认仅保留「启用开关 / 固定节点出口 IP / 自动检测间隔（默认 5 分钟）/ 立即检测」，原 OpenClash / Mihomo 控制器与代理端口配置完整保留在「高级模式」折叠区；支持首屏自动检测、切回前台与网络切换防抖刷新、后台暂停与失败保留上次结果。
- **安全加固**：`/api/geoip` 仅接受校验通过的公网 IP 参数（拒绝私网/Tailscale/元数据地址/任意 URL），内置 60 秒 15 次限流与 24 小时缓存。

## v2.14.0 (2026-12-10)

### 新增 OpenWrt 代理出口信息模块（Proxy Egress）
- **后端只读采集与安全引擎**（`portal/proxy_egress.py`）：零第三方依赖，只读对接 OpenClash / Mihomo External Controller REST API（支持嵌套策略组解析与循环保护），通过 OpenWrt 实际 HTTP / SOCKS5 代理路径实测代理出口 IPv4/IPv6（绝不以 OECT 宽带出口冒充），结合 HTTPS GeoIP（`ipwho.is` 主查询 + `ipinfo.io` 备用）按 IP 缓存 24 小时。
- **缓存合并与诚实状态机**：节点状态 30 秒缓存、代理出口 IP 5 分钟缓存，检测到节点切换时自动合并刷新出口 IP；明确区分「代理有效 / 直连出口 / 代理未运行 / 数据过期 / 未配置 / 未知」，异常时保留最后有效数据并标注过期；严格限制控制器与代理地址仅允许内网或 Tailscale IP，密钥仅存服务端不暴露给前端。
- **桌面端与移动端无缝融入**：桌面左侧 Internet 面板在宽带与 Tailscale 之间新增可折叠「代理出口」模块（支持一键复制、隐私遮挡、手动刷新）；手机端仅在确认接入 OpenWrt 网段时于顶部网络卡片内嵌入紧凑单行摘要，不影响 6 台设备首屏展示；其他网络默认折叠但可手动展开查看；设置页新增 OpenWrt 代理出口可视化配置。

## v2.13.1 (2026-12-10)

### 实时流量折线图铺满容器宽度修复
- 修复手机端 Internet 面板中实时流量折线图因固定 `viewBox="0 0 260 46"` 居中导致左右留白、曲线偏短的问题，改为按容器实际宽度动态铺满 100%，同时优化低速率（Kbps 级）纵向振幅可读性并保持采样圆点正圆不变形。

## v2.13.0 (2026-12-10)

### UniFi Network 商业级动态视觉专项升级
- **UniFi 统一动效体系与四档动画等级**：引入克制商业缓动曲线 `cubic-bezier(0.2, 0, 0, 1)` 与入场曲线 `cubic-bezier(0.16, 1, 0.3, 1)`，取消设备卡片悬浮弹跳；设置 → 外观新增四档动画等级（关闭 / 轻量 / 标准 / 增强），桌面默认增强、手机默认标准，按终端独立保存并自动尊重系统 `prefers-reduced-motion`。
- **UniFi Animated Topology 动态拓扑**：按真实链路语义区分渲染——已确认 Tailscale Direct 为蓝色细小流动光点，SOCKS5 为紫色流动光点，DERP/Peer 中继为橙色缓慢流动虚线，局域网为绿色细实线，未知路径为灰色静态虚线，异常/离线为红色静态线；新增独立「暂停动效 / 播放动效」开关，悬停节点高亮关联链路并弱化非相关节点。
- **Internet Activity 实时流量与健康条精修**：下载（`#0DA9C5`）/ 上传（`#9365D8`）速率数字支持 `300ms` rAF 平滑插值与固定宽度 `tabular-nums`（Kbps/Mbps 切换零抖动），实时曲线右侧新增最新采样圆点高亮与增强模式平滑右入过渡（不增加任何后端采集频率）；点击 Internet Health 时间轴直接跳转网络诊断。
- **零额外功耗与后台/离屏自动暂停**：通过 `Page Visibility API` 与 `IntersectionObserver` 在切后台或组件离屏时自动暂停全部持续 SVG 动画，零第三方动画库依赖。

## v2.12.1 (2026-12-10)

### 网页升级状态锁与版本拉取修复
- **修复「正在升级中」残留误报**：`portal/updater.py` 在检测到 `update_status.json` 为 `running` 时，实时核查 `systemctl is-active homelab-portal-update.service`，若升级服务已结束则自动解除陈旧状态锁。
- **修复版本列表截断**：GitHub Tags 检查由 `per_page=8` 扩大至 `per_page=100`，确保仓库标签增多后始终准确识别最新版本。
- **升级按钮交互反馈**：点击「立即升级」后按钮即时切换为「正在升级中...」并在异常/超时后自动恢复。

## v2.12.0 (2026-12-10)

### iPhone / Safari / iOS PWA 移动端专项精修（桌面端保持不变）
- **顶部工具栏精简**：移动端仅保留 `Logo + 名称 + 全局搜索 + 更多菜单`，将刷新、主题切换、同步详情、互联网详情与软件更新收纳入 iOS 底部 Action Sheet，「+ 添加」移至设备列表标题区，减少顶部安全区多余留白。
- **紧凑网络状态卡片**：默认展示站点、运营商 Logo、签约带宽、在线状态、节点下载/上传速率（`tabular-nums`，明确标注节点流量）与服务可达数量，点击卡片展开完整 IP/NAT/Tailscale/测速详情。
- **单行筛选工具栏与统一显示菜单**：左侧横向滚动站点筛选，右侧合并为单一「显示」按钮，收纳列表/卡片切换、设备排序与首页模块布局（自动记忆用户选择，移动端首次默认高密度列表模式）。
- **62px 精细设备行与 iOS 长按快捷菜单**：40px 设备缩略图 + 15px 设备名 + 12.5px 省略号 IP + 7px 无障碍状态圆点（区分正常/异常/过期/受限）+ 44×44px 独立「更多」热区；整行点击一键进后台，长按或点击「更多」弹出 iOS 原生风快捷菜单（进后台/复制地址/置顶/其他服务/SSH/详情/编辑/二次确认删除），滑动滚动自动取消长按不冲突。
- **PWA 下拉刷新、按需网络概览与 Safari 专项适配**：支持 standalone PWA 下拉刷新（保留列表/筛选/滚动位置且不重载页面）；网络概览默认折叠为单行摘要条并记忆展开态；保留各 Tab 独立滚动位置；移动端输入框统一 `16px` 防止 Safari 自动放大，浅色背景统一 `#F4F5F7` 与 `12px` 圆角。

## v2.11.2 (2026-12-10)

### 升级下载链路优化（6 并发直下）
- 移除容易在 `gh-proxy.com` 上触发 `codeload.github.com` 45 秒超时的 `.tar.gz` 归档包下载尝试，改为直接通过 `raw.githubusercontent.com` **6 并发下载**全部源码与静态资源（支持 `gh-proxy.com` → `ghfast.top` → 直连逐文件自动回退），实测数秒即可完成升级。

## v2.11.1 (2026-12-10)

### 移动端 UI 修复与网页一键升级提速加固
- **网页一键升级提速与防超时**：`install.sh` 升级为优先单次下载 GitHub 源码归档包（`.tar.gz`，替代原有 32 次串行 raw 文件请求）并支持 `gh-proxy.com` → `ghfast.top` → GitHub 直连自动回退；前端轮询改为墙钟时间判定（上限 4 分钟），解决手机端升级超时失败问题。
- **清除升级日志 ANSI 乱码**：`install.sh` 非终端环境下输出纯文本日志，同时 `portal/updater.py` 与前端双重剥离 ANSI 颜色转义符。
- **修复移动端顶部标题重叠**：移动端 `.topbar-left` 与 `.brand-title` 启用自适应省略号截断并收紧右侧图标间距，确保出现「新版本」徽标时不再与标题文字重叠。
- **修复设置页按钮换行无间距**：将设置页「关于」「导入导出」「站点操作」按钮组改为外部 CSS 类 `.setting-actions-row`（避免被严格 CSP `style-src 'self'` 拦截内联样式），恢复正常的换行间距。

## v2.11.0 (2026-12-10)

### 产品精修、性能优化与长期运行稳定性加固
- **前端差量渲染与零闪烁更新**：`renderDevices()` 引入签名差量比对，数据未变化时跳过整表 DOM 重建，彻底消除 30 秒轮询时的界面闪烁与滚动跳动；实时流量迷你图（3 秒更新）与服务健康环形图均升级为 **SVG 原地属性更新**，不再反复销毁重建节点。
- **请求治理与生命周期清理**：`fetchWithTimeout()` 支持按通道自动 `AbortController` 取消过期在途请求，配合递增请求序号杜绝旧响应覆盖新状态；重复错误 Toast 增加 3.5 秒合并防刷屏；`pagehide` 时彻底清理全部定时器与在途请求。
- **PWA 升级防混用**：`html/sw.js` 对 HTML/JS/CSS 强制 `cache: "no-cache"` 网络优先且离线回退支持 `ignoreSearch: true`，静态图标采用缓存优先+后台更新，杜绝升级后新旧静态资源混用。
- **左侧 Internet 面板层级精修与统一设计系统**：左侧栏宽度统一 `248px`，精简默认常驻核心信息（站点/运营商/速率曲线/互联网响应/Health/Tailscale 运行状态），将 IP/网关/NAT 详情与宽带测速收纳入独立折叠区；深色主题与触屏 `@media (hover: hover)` 全面规范化。

## v2.10.0 (2026-12-10)

### 商业级最终视觉与交互精细化升级
- **设备列表效率与视觉升级**：表格设备缩略图增至 `44×44px`（悬停 `180ms` 轻微放大 `1.05×`），设备名称 `15px / 600` 下方直显管理 IP 与一键复制按钮；整行点击直接进入默认后台（零多余点击），独立 `•••` 按钮打开详情抽屉，新增右键快捷菜单（打开后台 / 详情 / 复制地址 / SSH / 置顶 / 编辑）。
- **左侧 Internet 面板视觉精修**：新增带 `200ms` 滑块动画的站点双标签切换 + 当前接入网络标识条；下载（`#0DA9C5`）/ 上传（`#9365D8`）速率数字增至 `21px` 粗体并带透明面积填充实时流量图；IPv6 / NAT / 运行时间支持折叠；修正 Internet Health 橙色降级槽位统计口径，短于 24 小时采样明确标注「采样期 X%」。
- **网络概览交互升级**：核心 KPI 卡片新增统一线性图标与 `30px` 大字号；响应趋势折线图新增真实时间范围切换（全部 / 15m / 1h）与低透明度面积填充；设备耗时柱状图新增默认 / 降序 / 升序切换。
- **首页模块自定义布局与动效开关**：新增「自定义首页布局」弹窗，支持 9 大模块的显示、隐藏与顺序调整；手机端默认优先展示设备、网络概览按需展开；新增「关闭页面微动效」设置项并自动尊重 `prefers-reduced-motion`。

## v2.9.2 (2026-12-10)

### 服务健康环形图视觉精修
- 重构健康环形图 SVG 为原生 `120×120` 坐标系，收窄圆环至 `8.5px` 留足内环呼吸空间，优化中心百分比字号、字重与弱化 `%` 符号层级，视觉更精致克制。

## v2.9.1 (2026-12-10)

### 设置页布局修复
- 修复严格 CSP（`style-src 'self'`）下，设置页「设备离线 / 恢复推送通知」与「服务端历史快照」行内样式失效导致的左右留白排版问题，改为标准 CSS 类 `.setting-row-stack` 上下紧凑排列。

## v2.9.0 (2026-12-10)

### 五项核心实用升级（全零第三方依赖）
- **国内 TCP 443 默认延迟目标**：默认目标切换为更稳定的国内 TCP 443 节点（阿里 DNS `223.5.5.5:443`、腾讯 DNS `1.12.12.12:443`、百度 `www.baidu.com:443`），消除国内宽带屏蔽外部 TCP 53 / 海外丢包导致的假性「部分异常」。
- **24h 健康与趋势重启持久化**：`InternetMonitor` 与 `ProbeEngine` 新增 24 小时滚动落盘（`data/internet_health.json`、`data/probe_trend.json`），网页一键升级或重启服务后健康时间轴与响应曲线无缝衔接不归零。
- **设备离线 / 恢复推送通知（Bark / Webhook）**：新增 `portal/notify.py` 与设置页配置，支持 iPhone Bark 与飞书/企业微信/通用 Webhook（默认关闭、带防抖冷却、支持一键发送测试推送）。
- **全端 Tailscale 后台快捷入口**：在左侧/手机端 Internet 抽屉的「Tailscale 状态」标题旁及「设置 → 关于」同步新增 `后台 ↗` 快捷入口。
- **远端站点轻量只读采集器**：新增 `scripts/remote-agent.py`（纯 Python 标准库，仅监听 Tailscale IP）与 Portal 后台拉取机制；在设置中填入远端节点采集地址后，金叶等远端站点也可展示真实公网 IP、出口延迟与节点流量。

## v2.8.0 (2026-12-10)

### 概览完整内嵌至设备首页，精简为 4 个一级导航
- 将完整「网络概览」（KPI 指标、服务健康环形图、TCP/HTTP 平均响应趋势图、设备响应耗时柱状图、站点子网与异常设备）直接合并至首页设备列表下方，无需额外跳转即可一屏浏览。
- 移除桌面左侧导航栏与手机底部导航栏中的独立「概览」Tab，全端精简为 **设备 / 拓扑 / 诊断 / 设置** 四个一级入口，为桌面左侧 Internet 面板释放更多展示空间。

## v2.7.7 (2026-12-10)

### 顶栏快捷入口
- 顶栏位置状态旁新增 **Tailscale 后台快捷入口**（带 Tailscale 9 点标识与外链箭头），点击一键新标签页直达 `https://login.tailscale.com/admin/machines`。

## v2.7.6 (2026-12-10)

### 新增兄弟 DCP-1519 打印机产品图
- 新增本地化透明 PNG 高清产品图 `html/devices/printer-dcp1519.png`，设备图标选择「打印机」或名称包含 `1519` / `DCP` / `兄弟` / `CUPS` / `打印` 时自动匹配显示。

## v2.7.5 (2026-12-10)

### 手机端网络信息直显与卡片溢出修复
- **手机端首页直显网络信息卡片**：打开页面无需点击顶部地球图标，直接展示当前站点 / 5G 外部网络、运营商高清 Logo、实时下载 / 上传速率与公网 IPv4，点击卡片即可展开完整网络详情抽屉。
- **修复手机端常用设备卡片 `↗` 箭头溢出**：约束卡片容器与地址栏宽度，移动端长 IP+端口（如 `192.168.31.188:10100`）与右上箭头对齐留白清晰、不再顶边裁切。

## v2.7.4 (2026-12-10)

### 左侧 Internet 面板自动匹配当前网络环境
- 自动根据当前设备实际接入的网络环境锁定显示（例如接入嘉森局域网仅显示「嘉森 · 局域网接入」，接入金叶仅显示「金叶」），取消冗余并排双 Tab，右侧保留极简切换图标以备临时查看其他站点。
- 新增外部网络环境识别展示：使用手机 5G / 蜂窝网络或外部 Wi-Fi 远程接入时，自动显示「手机 5G / 蜂窝网络」「外部 Wi-Fi 网络」或「移动 5G / 外部 Wi-Fi」及 Tailscale 远程链路状态。

## v2.7.3 (2026-12-10)

### 严格区分公网 IPv4 / IPv6
- `portal/internet.py` 使用 `ipaddress` 严格校验协议族（`version == 4` / `version == 6`），并移除双栈域名 `myip.ipip.net`，全部使用纯 IPv4 / 纯 IPv6 查询源，杜绝在双栈宽带环境下把 IPv6 地址填进公网 IPv4。

## v2.7.2 (2026-12-10)

### 细节修复
- 修复更新弹窗及表单内复选框（`.field label.check-row`）被 `.field input { width: 100% }` 覆盖导致的勾选框居中错位问题。

## v2.7.1 (2026-12-10)

### 公网 IP 与 Tailscale Netcheck 大陆网络采集修复
- **修复国内网络公网 IPv4 报错 `URLError`**：优先接入国内高可用公网 IP 接口（`myip.ipip.net`、`members.3322.org`、`4.ipw.cn`、`api-ipv4.ip.sb`），并在全部 HTTP 接口失败时自动回退至 `tailscale netcheck` 返回的 `GlobalV4` / `GlobalV6`。
- **修复 NAT 特征 / UDP / UPnP/PMP/PCP 长期显示「待检测」**：将 `tailscale netcheck` 超时从 `4.5s` 放宽至 `12s` 以适配大陆 DERP 探测，注入完整 `PATH` 与可写 `HOME=/tmp`（兼容 `ProtectHome=yes`），支持旧版 Tailscale 文本输出回退解析，失败后 60 秒自动重试。

## v2.7.0 (2026-12-10)

### 首页更新提示与页面内一键安全升级
- **自动版本检测与顶栏更新徽章**：新增 `portal/updater.py` 与 `/api/update/check`（非阻塞后台检测 + 1 小时缓存，支持国内加速代理回退），检测到新版本后在首页顶栏显示简洁蓝色升级徽章，同时在「设置 → 关于」提供手动「检查更新」。
- **页面内一键安全升级**：新增独立受控更新脚本 `scripts/self-update.sh` 与独立 `homelab-portal-update.service`（oneshot root 单元），`install.sh` 仅下发零参数最小权限 `sudoers` 规则（仅允许触发该更新单元），不破坏 Web 服务非 root 安全隔离；升级过程自动复用原子切换、源码校验、健康检查与失败自动回滚，前端实时展示进度并在重启完成后自动刷新页面。

## v2.6.2 (2026-12-10)

### 运营商标准高清 Logo 本地化
- 新增本地化透明 PNG 运营商高清图标（`html/isp/cmcc.png` 中国移动、`html/isp/cucc.png` 中国联通、`html/isp/ctcc.png` 中国电信），在「设置 → 家庭网络」填写关键词（`移动` / `联通` / `电信`）即自动匹配显示，支持浅色与深色模式及 PWA 离线缓存。

## v2.6.1 (2026-12-10)

### 本地站点识别修复与运营商矢量 Logo 自动匹配
- **修复本地站点被误判为远端 TS 直连 & 上传/下载速率不显示**：修复保存站点配置时覆盖 `site.id` 导致 `local_site` 与站点不匹配的问题；后端新增基于宿主机真实局域网 IP 自动匹配本地站点 CIDR 的兜底逻辑，无需手动修改 `config.json` 即可自动恢复本地站点（局域网状态、实时上传/下载网卡速率、公网 IP、延迟探测与 Speed Test）。
- **运营商关键词自动匹配矢量 Logo**：在「设置 → 家庭网络」直接输入关键词（如 `移动 600M`、`联通 300M`、`电信 1000M`、`广电`），左侧 Internet 面板自动展示对应的本地化矢量 SVG 运营商 Logo。

## v2.6.0 (2026-12-10)

### 左侧固定互联网状态面板与数据采集彻底修复
- **桌面端左侧永久固定（256px 展开 / 64px 收起）**：彻底取消桌面端右侧弹出式 Internet 抽屉与灰色遮罩；将 UniFi 风格互联网状态面板固定迁入左侧导航栏下方（位于「设置」与「收起导航」之间），打开页面即见、零点击、独立纵向滚动且零遮罩，完全不干扰主页面设备快捷访问。
- **左侧收起态与移动端适配**：桌面端收起至 64px 图标导航时，自动切换为紧凑型网络状态指示图标（点击一键展开），记忆展开/收起状态；移动端（`< 960px`）保留顶部地球图标呼出的独立底部抽屉。
- **彻底修复“互联网状态获取失败”**：重写 `portal/internet.py`，将原本同步阻塞 10–22s 的公网 IP、延迟探测与 `tailscale netcheck` 全部改为非阻塞后台并发采集，`/api/internet` 响应时间降至 `< 15ms`；各采集模块错误独立隔离，保留上次成功数据，单模块失败不再导致整个面板崩溃。
- **数据自动关联与细节打磨**：站点网关 IP 与主路由器名称自动关联已有设备列表中的路由器，免去重复填写；Tailscale 子网路由改为独立折叠列表（每条 CIDR 独占一行）；IPv6 超长地址自动省略且悬停显示完整内容；24h 健康条诚实展示已采集时长；默认延迟目标更新为阿里 DNS（223.5.5.5）、腾讯 DNS（119.29.29.29）与 Cloudflare（1.1.1.1，非关键目标）。

## v2.5.0 (2026-12-10)

### UniFi 风格互联网与 Tailscale 状态侧栏
- **右侧独立状态侧栏（300px 宽屏 / 移动端底部抽屉）**：支持展开、收起与状态记忆，窄屏自动隐藏不挤压设备快捷访问，收起或切后台自动暂停高频轮询。
- **多站点切换与宽带信息**：支持按站点切换（自定义运营商、签约带宽、网关与主路由型号）；实时下载（`#20B9D5`）与上传（`#9365D8`）双系列流量图基于 Linux `/proc/net/dev` 真实网卡计数器计算，明确标注为 Portal 服务器网卡流量，绝不冒充主路由总带宽。
- **IP 隐私遮挡与快捷复制**：展示公网 IPv4 / IPv6、网关 IP、主路由器型号、NAT 映射特征与服务器运行时间，支持一键隐藏/显示隐私及点击复制（绿色 `✓` 反馈）。
- **可自定义互联网延迟与 24h 健康时间轴**：默认内置大陆直连目标（百度 / 阿里 DNS / 腾讯 DNS），支持切换或自定义 Microsoft / Google / Cloudflare，严格标注 `TCP 建连` / `HTTP 请求` 口径；48 格 24h 健康条如实区分正常（绿）、部分异常（橙）、断网（红）与无数据（灰），悬停查看详情。
- **轻量宽带测速与 Tailscale Netcheck**：新增互斥锁保护的 `Run Now` 实时下载测速（零重型依赖，定时测速默认关闭）；底部集成 Tailscale 状态模块，低频采集真实 `tailscale netcheck`（UDP、NAT 映射特征、UPnP / NAT-PMP / PCP）。

## v2.4.0 (2026-12-09)

### 商业级 UI / UX 精细化升级与真实性修正
- **Spotlight / Raycast 全局快捷搜索**：支持 `Ctrl+K` / `Cmd+K` / `/` 呼出，支持设备/多服务/IP/站点实时搜索、关键词高亮、最近访问、`↑/↓` 键盘选择、`Enter` 直达后台、`Tab` 打开详情、`Esc` 关闭。
- **精细化微动效与视觉打磨**：常用设备卡片升级 `58×58` 大缩略图，Hover 上浮 2px、品牌蓝边框、图片 1.04× 缩放、右上箭头轻移及 `scale(0.98)` 按压反馈；表格去重状态列、浅蓝行悬停、地址复制 `✓ 已复制` 绿色反馈（1.5s 恢复）；侧边栏选中指示条、收起态 Tooltip、页面平滑淡入、抽屉 `240ms` 滑入与焦点/滚动锁定、首次无缓存轻量骨架屏、后台自动暂停持续动画。
- **概览图表全面交互化**：环形图中心百分比与计数；折线图真实 `HH:MM` 时间轴、鼠标悬停十字定位线与实时 Tooltip、TCP/HTTP 图例开关、仅首屏播放入场动画；柱状图明确标注 `TCP 建连` / `HTTP 请求` 耗时；首页底部 Sparkline 明确标注统计口径；无异常设备时自动压缩面板空白。
- **拓扑星型总线重构**：彻底修正同站点设备串联问题（改为站点总线独立分叉），仅已确认活跃 Tailscale 链路使用低频流动虚线，悬停节点高亮相关链路并弱化无关节点，支持缩放、拖动、适应画布与一键居中。
- **诊断页实时步骤与中文异常原因**：展示 4 步真实检测流程（执行中真实加载动画 + 完成状态）及中文异常解释。
- **后端口径修正**：`HEAD → GET` 回退时在同一连接重测 `tcpMs`（不混用不同连接耗时）；`100.64.0.0/10` 来源不再误判为物理局域网；区分本地主网段与本地站点次级子网路由。

## v2.3.0 (2026-12-09)

### 产品定位升级：专业设备启动台 + 轻量网络监控
- **首屏聚焦快捷访问**：导航按使用频率重排为 **设备 → 概览 → 拓扑 → 诊断 → 设置**；首页从上到下依次为「常用设备置顶区 → 最近访问条 → 全部设备（默认卡片模式，点击卡片直达默认后台，独立 `⋯` 打开右侧详情抽屉）→ 底部轻量网络概况条（迷你健康环形图 + 响应 Sparkline）」。
- **单设备多服务入口**：后端 `portal/security.py` 与前端编辑器新增 `services[]` 支持（如群晖 DSM / Photos / Drive、飞牛管理/Docker、路由器代理后台等），支持自定义名称、URL 及设置默认服务，兼容现有单地址设备零破坏升级。
- **瞬时渲染不阻塞**：页面启动立即从本地缓存渲染设备列表，点击访问绝不等待网络探测完成。
- **概览页真实可视化**：后端 `ProbeEngine` 新增轻量内存探测采样环（零数据库负担），概览页以原生 SVG 呈现 **服务健康环形图、TCP/HTTP 平均响应趋势折线图、设备耗时对比柱状图**，零伪造数据。

## v2.2.0 (2026-12-09)

### 商业级 UniFi Network UI 全面重构（90% UniFi · 10% Apple）
- **全新商业级框架与设计系统**：52px 全局顶部工具栏 + 64px 可展开左侧图标导航栏（概览 / 拓扑 / 设备 / 诊断 / 设置）+ 368px 右侧设备详情抽屉；浅色 `#FFFFFF`/`#F7F8FA`、深色 `#15171A`/`#1E2024`、品牌蓝 `#006FFF`、正常绿 `#19A66A`，6–8px 精密圆角与 1px 细边框，彻底去除大面积灰底、厚重阴影、彩色方块图标与多余胶囊。
- **高密度设备表格与自定义列**：设备页为默认首页，桌面端默认 UniFi 风格紧凑表格（48–56px 行高），支持自定义显示列、单击行展开右侧详情抽屉、单击名称或快捷按钮直达后台，保留卡片视图、排序、搜索、复制 IP/SSH 与置顶。
- **本地透明硬件产品缩略图**：内置 5 款统一透明背景硬件产品图（NAS、迷你服务器、主路由器、AX3000 路由器、OpenWrt 网关），未匹配时降级为中性线性 SVG，并支持自定义上传。
- **纯真实数据概览页与可缩放拓扑画布**：概览页仅呈现真实站点、设备、可达率、Tailscale 状态与 TCP/HTTP 耗时（零伪造曲线/流量/CPU）；拓扑页支持缩放与拖拽，实线区分已确认链路，虚线区分逻辑配置或未知路径，点击节点展开详情抽屉。
- **独立移动端体验**：紧凑顶栏 + 状态条 + 原生 App 列表 / 可选双列卡片 + 底部抽屉详情 + 5 栏安全区域底部导航。

## v2.1.0 (2026-12-09)

### 全新 UI / UX 设计重构（Apple Home · UniFi · Vercel）
- **全新设计系统**：建立基于 CSS Variables 的完整浅/深色视觉规范（浅色 `#F2F3F7`/`#FFFFFF`，深色 `#101115`/`#22242A`，品牌主色 `#3478F6`，圆角 `20px`/`12px`），完全移除大面积蓝色渐变与底部悬浮大胶囊，零外部字体与 CDN。
- **四栏主导航**：移动端采用适配安全区域的 iOS 底部 Tab Bar，桌面端采用紧凑左侧边栏，独立划分为 **设备 / 拓扑 / 诊断 / 设置** 四个页面。
- **首页与设备卡片重构**：中性网络概览卡；支持卡片与紧凑列表双布局（自动记忆）、当前所在站点优先置顶展示、骨架加载态与空状态；每张卡片精简操作，通过 `⋯` 操作菜单集中提供编辑、复制 IP/SSH、选择地址、置顶、详情、删除；支持 12 款本地 SVG 图标与自定义设备图片上传（前端自动压缩为轻量缩略图，后端严格校验 Data URI 拒绝 SVG XSS）。
- **独立网络拓扑页**：轻量原生 SVG 拓扑图，基于真实配置与探测结果展示客户端、Portal、各家庭站点、子网路由节点与设备在线状态，支持点击任意节点查看详情。
- **独立网络诊断页**：分离展示服务端视角与客户端视角探测明细、TCP/HTTP 响应耗时、最近状态变更记录，支持一键重新检测与复制完整诊断报告。
- **iOS 分组设置页**：按外观、家庭网络、设备管理、数据与安全、关于分组，完整接入站点/CIDR 编辑、导入导出、历史快照恢复、管理员口令与更新日志。

## v2.0.1 (2026-12-08)

### 稳定性修复（P0）
- **Tailscale 链路归因修正**：彻底分离 `Portal ↔ 远端站点`、`客户端 ↔ Portal`、`客户端 ↔ 设备` 三个视角；子网路由离线不再直接将整站设备判为离线；`find_peer_for_cidrs` 升级为严格最长前缀 CIDR 匹配（`PrimaryRoutes` 优先于 `AllowedIPs`，同网段优先在线节点）；LocalAPI 增加单飞去重与 3 秒错误短缓存。
- **TCP 与 HTTP 状态彻底分离**：不再将 TCP 建连成功直接视为服务正常；独立区分 `http_ok`、`auth_required (401/403)`、`http_error (5xx)`、`tls_error`、`tcp_only`、`policy_blocked`、`timeout`、`unreachable`；新增 `HEAD -> GET` 回退与可配置 `verify_tls`。
- **多端同步与冲突保护**：前端增加本地草稿（`DRAFT_KEY`）+ 串行保存队列 + 409 冲突解决弹窗（绝不覆盖未保存修改）；断网恢复与修改口令后自动重试；前台切回检查 `revision` 自动同步；服务端强制 `POST /api/devices` 与 `POST /api/backups/restore` 提供 `expectedRevision`。
- **智能地址与缓存治理**：补全 `fallback` 地址与设备级 `preferredUrl`；多地址独立探测并提供备用地址建议（绝不静默跳转未验证地址）；探测缓存绑定 `(revision, urls)`，编辑/删除设备即时失效并清理历史；首次失败标为 `checking_retry` 而非立即判不可达。
- **安全加固**：`config.json` 损坏时强制 Fail-Closed 只读保护；管理员口令默认仅存 `sessionStorage`；严格拦截 URL 凭证与控制字符、IPv6 特殊保留地址、Host 校验、CSP 响应头、请求超时与并发信号量；安全异常脱敏记录至 stderr。
- **原子安装与完整回滚**：`install.sh` 升级为 `releases/<ver>` + `current` 符号链接原子切换、`flock` 互斥锁、`ERR` 陷阱全链路回滚（覆盖代码、systemd/Docker 模式、端口与数据备份）、`/api/health` 精确校验 `app` 与 `version`；新增 `migrate_v1_to_v2` 无损迁移（不覆盖已存在有效 `config.json`）。
- **PWA 完善**：`sw.js` 缓存版本同步至 `homelab-portal-v2.0.1` 且仅清理自身前缀缓存；离线立即标过期；新增自动/浅色/深色三档主题。

### 轻量功能增强
- 网页端新增站点/CIDR 配置编辑器（`POST /api/config`）与配置文件一键下载（`GET /api/config/export`）。

## v2.0.0 (2026-12-08)

### 架构与安全性（P0 修复）
- 后端拆分为 `portal/` 标准库模块化架构（`server.py`、`tailscale.py`、`probe.py`、`storage.py`、`security.py`），保持零第三方 Python 依赖。
- 修复前端持久化 XSS 与 URL 注入：全量改用安全 DOM API（`createElement` / `textContent`），前后端双端限制仅允许 `http://` 与 `https://`。
- 默认使用**非 root 用户**运行（systemd `User=homelab-portal` / Docker `user: 10001:10001` + `cap_drop: ALL`），依靠 Tailscale `SO_PEERCRED` 内核凭证实现真正的只读 LocalAPI 访问。
- 移除对 `X-Real-IP` 的无条件信任，仅在命中 `trusted_proxies` 时解析转发头；写接口增加同源 CSRF 校验与可选 `admin_token` / 只读模式。
- 公开仓库配置彻底脱敏（`config.example.json` / `devices.example.json`），兼容旧版 `devices.json` 自动无损迁移。

### Tailscale 链路与双层探测（P0 修复）
- 彻底移除基于延迟猜测连接方式的逻辑，严格解析 Tailscale LocalAPI `Online`、`Active`、`CurAddr`、`Relay`、`PeerRelay`、`PrimaryRoutes`。
- 改用 Python `ipaddress` 严格 CIDR 匹配，Tailscale IPv4 严格限定 `100.64.0.0/10`、IPv6 限定 `fd7a:115c:a1e0::/48`。
- 新增服务端 TCP + HTTP/HTTPS 双层探测（SSRF 白名单校验、防 DNS 重绑定、不跟随重定向、并发上限 8、10 秒缓存、连续 2 次失败才标不可达），独立展示 TCP 与 HTTP 耗时。

### 多端同步与 PWA 体验
- 引入 `revision` 乐观锁防止多端并发覆盖，使用 `threading.Lock` + 独立临时文件 + `fsync` 原子落盘，自动保留最近 10 份配置快照并支持一键恢复。
- 前端拆分为 `index.html`、`app.css`、`app.js`、`sw.js`，新增 `icon-192.png`，支持前台 30 秒刷新、后台自动暂停轮询、智能多地址切换、常用置顶与极简 SVG 链路拓扑。

### 部署与工程化
- 重构 `install.sh`：临时目录原子下载、端口占用检测、自动备份、`/api/health` 健康检查与失败自动回滚。
- 新增 `tests/` 单元测试套件与 GitHub Actions CI 工作流。

## v1.0.0 (2026-12-08)
- 初始版本：单文件前端 + 轻量 Python 后端 + 基础 Tailscale 状态展示与一键安装脚本。
