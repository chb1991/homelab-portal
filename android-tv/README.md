# Homelab Portal TV (Android TV 客户端)

面向 **Android 6.0+（API 23+）** 智能电视与机顶盒（含小米电视 4 等老旧系统 WebView 设备）的原生轻量 Java 客户端。

- **零第三方运行依赖 / 无 Google Play 依赖**：纯 Android SDK 原生实现，安装包体积约 200 KB 级。
- **双入口兼容**：默认加载服务端 Android 6.0 专用 ES5 页面 `/tv/`（零白屏、纯遥控器空间焦点导航、支持设备控制台与网络监控大屏）；现代 Android TV 亦可在客户端设置内切换为完整版 `/` 入口。
- **严格 WebView 安全**：禁用文件/内容协议访问、严禁跳过 HTTPS 证书校验、仅放行 `http://` 与 `https://`、源站校验 JS Bridge（防止外链设备后台页越权调用客户端方法）。
- **低功耗与防烧屏**：屏幕常亮默认关闭、退入后台立即暂停 WebView 定时器并释放常亮锁、网络中断采用有上限指数退避重连（`3s → 6s → 12s → 24s`）。

---

## 一、通过 GitHub Actions 获取 APK（无需本机安装 Android Studio）

1. 在 GitHub 仓库打开 **Actions → Android TV APK Build**。
2. 点击 **Run workflow**（或在 `android-tv/` 变更推送时自动构建）。
3. 构建完成后，在底部 **Artifacts** 下载：
   - `Homelab-Portal-TV-v0.1.0.apk`
   - `Homelab-Portal-TV-v0.1.0.apk.sha256`

### 正式签名说明（推荐配置后用于长期覆盖升级）

默认未配置 Secrets 时，Workflow 会自动使用测试签名生成可安装的测试版 APK。  
**注意**：从测试签名切换到正式签名时，需先在电视上卸载测试版再安装正式版；之后所有正式签名版本均可直接覆盖升级。

如需启用正式签名，在本地生成 keystore：

```bash
keytool -genkeypair -v -keystore homelab-tv-release.keystore \
  -alias homelab-tv -keyalg RSA -keysize 2048 -validity 10000
```

然后在 GitHub 仓库 **Settings → Secrets and variables → Actions** 新增 4 个 Secrets（切勿将 keystore 或密码提交到代码仓库）：

- `ANDROID_KEYSTORE_BASE64`：`base64 -w 0 homelab-tv-release.keystore` 的输出
- `ANDROID_KEYSTORE_PASS`：Keystore 密码
- `ANDROID_KEY_ALIAS`：如 `homelab-tv`
- `ANDROID_KEY_PASS`：Key 密码

---

## 二、小米电视 4（Android 6.0）安装步骤

### 方式 A：U 盘侧载安装（最简单）

1. 在小米电视进入 **设置 → 账号与安全 → 安装未知来源的应用**，设为 **允许**。
2. 将 `Homelab-Portal-TV-v0.1.0.apk` 拷贝至 FAT32/exFAT U 盘根目录，插入电视 USB 口。
3. 在电视打开 **高清播放器 / 文件管理**，找到 U 盘中的 APK 按确认键安装。
4. 安装后可在电视「我的应用」看到 **Homelab Portal TV** 图标。

### 方式 B：局域网 ADB 安装

1. 在小米电视 **设置 → 关于 → 产品型号** 连续按确认键 7 次开启开发者模式，在 **账号与安全** 中开启 **ADB 调试**。
2. 在电脑执行：
   ```bash
   adb connect <电视局域网IP>:5555
   adb install -r Homelab-Portal-TV-v0.1.0.apk
   ```

---

## 三、首次连接与遥控器操作

1. 首次启动会进入 **连接配置向导**，输入你的局域网 Portal 地址（如 `http://<你的Portal内网IP>:5005`），先点「测试连接」验证 `/api/health`，确认正常后点击「保存并进入」。
2. 进入后按方向键可自由切换卡片与底部导航；按 **菜单键** 可呼出原生客户端设置（修改服务器地址、开关屏幕常亮、查看 Android 6.0 WebView 版本信息）。
3. 打开路由器 / NAS 管理后台后，直接按电视遥控器 **返回键** 即可逐级退回 Homelab Portal，不会困在外部网页中。
4. 后续升级 Portal 服务端页面、设备数据或网络图表**无需重装 APK**。
