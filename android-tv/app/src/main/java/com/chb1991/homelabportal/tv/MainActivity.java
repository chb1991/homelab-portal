package com.chb1991.homelabportal.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.ComponentCallbacks2;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * Homelab Portal TV Main Activity (v0.1.3 · API 23+ / Android 6.0 Mi TV 4 compatible).
 *
 * Security & Reliability Design:
 * - Zero file/content/universal file access on WebView.
 * - Strictly rejects invalid HTTPS certificates (never calls handler.proceed()).
 * - Only allows http:// and https:// navigation schemes.
 * - Origin-verified narrow native bridge (deprecated external browsing removed for TV 3.0).
 * - T-01: Two-phase foreground reconnect (fast 3/6/12/24s -> slow 60s), single pending task,
 *   immediate debounced recovery on Wi-Fi/network restoration, clean pause on screen-off, and
 *   strict separation between main-frame load errors vs in-page API XHR failures.
 * - T-05: Unified remote Menu key forwards to /tv/ Obsidian Settings modal when live, falling
 *   back to native settings dialog when Portal is unreachable or 404.
 * - T-06: Persists effective theme background color to minimize cold-start black/white flash.
 * - T-07: Gentle low-memory trim hook (notifies JS to trim buffers without evicting image cache).
 */
public class MainActivity extends Activity {

    public static final String EXTRA_RELOAD_PORTAL = "reload_portal";
    private static final int FAST_RETRY_LIMIT = 4;
    private static final int[] RETRY_DELAYS_SEC = new int[] { 3, 6, 12, 24 };
    private static final int SLOW_RETRY_DELAY_SEC = 60;
    private static final long NETWORK_RECONNECT_DEBOUNCE_MS = 2500L;

    private static final int THEME_BG_DARK = 0xFF0B1016;
    private static final int THEME_BG_LIGHT = 0xFFF0F3F7;
    private static final int THEME_TEXT_DARK = 0xFF9BB0C9;
    private static final int THEME_TEXT_LIGHT = 0xFF526174;

    private FrameLayout rootContainer;
    private WebView webView;
    private LinearLayout loadingOverlay;
    private TextView loadingText;
    private LinearLayout errorOverlay;
    private TextView errorDetailText;
    private TextView errorRetryCountdown;
    private Button errRetryBtn;
    private Button errConfigBtn;
    private Button errWifiBtn;
    private Button errExitBtn;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String portalBaseUrl = "";
    private String portalEntryUrl = "";
    private volatile String currentLoadedUrl = "";
    private boolean onPortalOrigin = true;
    private boolean mainFrameFailed = false;
    private boolean hasUsablePortalPage = false;
    private boolean isTvRoute404 = false;
    private boolean isActivityPaused = false;
    private boolean connectivityReceiverRegistered = false;
    private int autoRetryCount = 0;
    private long lastNetworkReconnectMs = 0L;
    private long lastBackToastMs = 0L;
    private String detectedUa = "";
    private Runnable pendingRetryTask = null;

    private final BroadcastReceiver connectivityReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (isActivityPaused || isTvRoute404 || errorOverlay == null) return;
            if (errorOverlay.getVisibility() != View.VISIBLE) return;
            if (!isNetworkConnected() || !isScreenInteractive()) return;
            long now = System.currentTimeMillis();
            if (now - lastNetworkReconnectMs < NETWORK_RECONNECT_DEBOUNCE_MS) return;
            lastNetworkReconnectMs = now;
            autoRetryCount = 0;
            cancelPendingRetry();
            loadPortalHome();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        applyImmersiveFullscreen();

        rootContainer = (FrameLayout) findViewById(R.id.rootContainer);
        webView = (WebView) findViewById(R.id.portalWebView);
        loadingOverlay = (LinearLayout) findViewById(R.id.loadingOverlay);
        loadingText = (TextView) findViewById(R.id.loadingText);
        errorOverlay = (LinearLayout) findViewById(R.id.errorOverlay);
        errorDetailText = (TextView) findViewById(R.id.errorDetailText);
        errorRetryCountdown = (TextView) findViewById(R.id.errorRetryCountdown);
        errRetryBtn = (Button) findViewById(R.id.errRetryBtn);
        errConfigBtn = (Button) findViewById(R.id.errConfigBtn);
        errWifiBtn = (Button) findViewById(R.id.errWifiBtn);
        errExitBtn = (Button) findViewById(R.id.errExitBtn);

        configureWebView();
        applyThemeBackground(Prefs.getLastTheme(this));
        bindNativeButtons();

        portalBaseUrl = Prefs.getServerUrl(this);
        if (portalBaseUrl == null || portalBaseUrl.isEmpty()) {
            openSetupScreen(true);
            return;
        }
        loadPortalHome();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra(EXTRA_RELOAD_PORTAL, false)) {
            portalBaseUrl = Prefs.getServerUrl(this);
            applyKeepScreenOnFlag();
            autoRetryCount = 0;
            loadPortalHome();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        isActivityPaused = false;
        applyImmersiveFullscreen();
        applyKeepScreenOnFlag();
        registerConnectivityReceiver();

        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
            if (mainFrameFailed && errorOverlay.getVisibility() == View.VISIBLE && !isTvRoute404) {
                if (isNetworkConnected()) {
                    autoRetryCount = 0;
                    loadPortalHome();
                } else {
                    scheduleBackoffRetry();
                }
            } else if (onPortalOrigin && !mainFrameFailed) {
                webView.evaluateJavascript("window.HomelabTV && window.HomelabTV.onHostResume && window.HomelabTV.onHostResume();", null);
            }
        }
    }

    @Override
    protected void onPause() {
        isActivityPaused = true;
        cancelPendingRetry();
        unregisterConnectivityReceiver();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (webView != null) {
            if (onPortalOrigin && !mainFrameFailed) {
                webView.evaluateJavascript("window.HomelabTV && window.HomelabTV.onHostPause && window.HomelabTV.onHostPause();", null);
            }
            webView.onPause();
            webView.pauseTimers();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        cancelPendingRetry();
        unregisterConnectivityReceiver();
        if (webView != null) {
            try {
                webView.removeJavascriptInterface("HomelabTVHost");
                webView.stopLoading();
                webView.destroy();
            } catch (Throwable ignored) {}
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
            cancelPendingRetry();
        }
        // T-07: Gentle JS buffer trim under memory pressure — intentionally avoids clearCache(false)
        // so static device WebPs are not evicted and repeatedly re-decoded.
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL
                || level == ComponentCallbacks2.TRIM_MEMORY_COMPLETE) {
            notifyWebLowMemory();
        }
    }

    @Override
    public void onLowMemory() {
        super.onLowMemory();
        notifyWebLowMemory();
    }

    private void notifyWebLowMemory() {
        if (webView == null || !onPortalOrigin || mainFrameFailed) return;
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                if (webView != null && onPortalOrigin && !mainFrameFailed) {
                    webView.evaluateJavascript(
                        "window.HomelabTV && window.HomelabTV.onLowMemory && window.HomelabTV.onLowMemory();",
                        null
                    );
                }
            }
        });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveFullscreen();
    }

    private void applyImmersiveFullscreen() {
        try {
            View decor = getWindow().getDecorView();
            decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        } catch (Throwable ignored) {}
    }

    private void applyKeepScreenOnFlag() {
        if (Prefs.isKeepScreenOn(this)) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private void applyThemeBackground(String effectiveTheme) {
        boolean isLight = "light".equals(effectiveTheme);
        int bg = isLight ? THEME_BG_LIGHT : THEME_BG_DARK;
        int txt = isLight ? THEME_TEXT_LIGHT : THEME_TEXT_DARK;
        try {
            getWindow().getDecorView().setBackgroundColor(bg);
        } catch (Throwable ignored) {}
        if (rootContainer != null) rootContainer.setBackgroundColor(bg);
        if (loadingOverlay != null) loadingOverlay.setBackgroundColor(bg);
        if (loadingText != null) loadingText.setTextColor(txt);
        if (webView != null) webView.setBackgroundColor(bg);
    }

    @SuppressWarnings("deprecation")
    private boolean isNetworkConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            NetworkInfo info = cm.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (Throwable ignored) {
            return true;
        }
    }

    private boolean isScreenInteractive() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isInteractive();
        } catch (Throwable ignored) {
            return true;
        }
    }

    @SuppressWarnings("deprecation")
    private void registerConnectivityReceiver() {
        if (connectivityReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(ConnectivityManager.CONNECTIVITY_ACTION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(connectivityReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(connectivityReceiver, filter);
            }
            connectivityReceiverRegistered = true;
        } catch (Throwable ignored) {}
    }

    private void unregisterConnectivityReceiver() {
        if (!connectivityReceiverRegistered) return;
        try {
            unregisterReceiver(connectivityReceiver);
        } catch (Throwable ignored) {}
        connectivityReceiverRegistered = false;
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void configureWebView() {
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        try {
            ws.setAllowFileAccessFromFileURLs(false);
            ws.setAllowUniversalAccessFromFileURLs(false);
        } catch (Throwable ignored) {}
        ws.setGeolocationEnabled(false);
        ws.setSaveFormData(false);
        try {
            ws.setSavePassword(false);
        } catch (Throwable ignored) {}
        ws.setMediaPlaybackRequiresUserGesture(true);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        detectedUa = ws.getUserAgentString();
        webView.addJavascriptInterface(new PortalHostBridge(), "HomelabTVHost");

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrlNavigation(url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && request != null && request.getUrl() != null) {
                    return handleUrlNavigation(request.getUrl().toString());
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                currentLoadedUrl = url == null ? "" : url;
                mainFrameFailed = false;
                isTvRoute404 = false;
                updateOriginState(currentLoadedUrl);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                currentLoadedUrl = url == null ? "" : url;
                updateOriginState(currentLoadedUrl);
                if (!mainFrameFailed) {
                    autoRetryCount = 0;
                    cancelPendingRetry();
                    loadingOverlay.setVisibility(View.GONE);
                    errorOverlay.setVisibility(View.GONE);
                    if (onPortalOrigin) {
                        hasUsablePortalPage = true;
                        pushHostInfoToPage();
                        webView.requestFocus();
                    }
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                // minSdk is 23 (API 23+ uses the WebResourceRequest overload below with exact isForMainFrame())
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M && failingUrl != null && failingUrl.equals(portalEntryUrl)) {
                    handleMainFrameError(description != null ? description : ("错误码 " + errorCode), failingUrl);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                // T-01: Strictly handle ONLY main-frame load failures; API XHR / subresource errors are
                // handled in-place by tv.js so the last usable dashboard remains visible with stale notice.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && request != null && request.isForMainFrame()) {
                    CharSequence desc = error != null ? error.getDescription() : "网络连接失败";
                    String url = request.getUrl() != null ? request.getUrl().toString() : "";
                    handleMainFrameError(String.valueOf(desc), url);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                // T-01: Never replace a live page with native error overlay for subresource/API HTTP errors.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && request != null && request.isForMainFrame() && errorResponse != null) {
                    int status = errorResponse.getStatusCode();
                    String url = request.getUrl() != null ? request.getUrl().toString() : "";
                    if (status == 404 && "tv".equals(Prefs.getEntryMode(MainActivity.this)) && UrlValidator.isSameOrigin(url, portalBaseUrl)) {
                        handleTvRouteNotFoundError(url);
                    } else if (status >= 500 && !hasUsablePortalPage) {
                        handleMainFrameError("服务端返回 HTTP " + status, url);
                    }
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Security policy: NEVER bypass HTTPS certificate verification!
                handler.cancel();
                handleMainFrameError("HTTPS 证书校验失败（未受系统信任），已拒绝不安全连接", error != null ? error.getUrl() : "");
            }
        });
    }

    private boolean handleUrlNavigation(String url) {
        if (!UrlValidator.isAllowedWebUrl(url)) {
            Toast.makeText(this, "已拦截非 HTTP/HTTPS 危险协议链接", Toast.LENGTH_SHORT).show();
            return true;
        }
        updateOriginState(url);
        return false;
    }

    private void updateOriginState(String url) {
        onPortalOrigin = UrlValidator.isSameOrigin(url, portalBaseUrl);
    }

    private void bindNativeButtons() {
        errRetryBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                autoRetryCount = 0;
                loadPortalHome();
            }
        });
        errConfigBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                cancelPendingRetry();
                openSetupScreen(false);
            }
        });
        errWifiBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                try {
                    startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Settings.ACTION_SETTINGS));
                    } catch (Exception ignored) {
                        Toast.makeText(MainActivity.this, "无法打开系统网络设置", Toast.LENGTH_SHORT).show();
                    }
                }
            }
        });
        errExitBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
    }

    private void loadPortalHome() {
        cancelPendingRetry();
        portalBaseUrl = Prefs.getServerUrl(this);
        portalEntryUrl = Prefs.buildPortalEntryUrl(this);
        if (portalEntryUrl.isEmpty()) {
            openSetupScreen(true);
            return;
        }
        mainFrameFailed = false;
        isTvRoute404 = false;
        hasUsablePortalPage = false;
        onPortalOrigin = true;
        errorOverlay.setVisibility(View.GONE);
        loadingText.setText("正在连接 " + portalEntryUrl + " ...");
        loadingOverlay.setVisibility(View.VISIBLE);
        webView.clearHistory();
        webView.loadUrl(portalEntryUrl);
    }

    private void handleTvRouteNotFoundError(String failingUrl) {
        cancelPendingRetry();
        mainFrameFailed = true;
        isTvRoute404 = true;
        hasUsablePortalPage = false;
        loadingOverlay.setVisibility(View.GONE);
        errorOverlay.setVisibility(View.VISIBLE);
        int chromeMaj = WebViewCompat.parseChromeMajor(detectedUa);
        String diag = "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
            + " · " + WebViewCompat.getWebViewPackageInfo(this)
            + (chromeMaj > 0 ? (" · Chromium " + chromeMaj) : "");
        errorDetailText.setText(
            "目标服务端暂未部署 /tv/ 专属电视页 (HTTP 404)\n"
            + "当前电视 WebView：" + diag + "\n"
            + "可先按「修改地址」切至「完整版 Web (/)」测试电视兼容性，或待服务端更新含 /tv/ 版本后重试。"
        );
        errorRetryCountdown.setText("按遥控器「菜单键」也可随时查看客户端与 WebView 诊断信息");
        errConfigBtn.requestFocus();
    }

    private void handleMainFrameError(String reason, String failingUrl) {
        if (!UrlValidator.isSameOrigin(failingUrl, portalBaseUrl) && !onPortalOrigin) {
            Toast.makeText(this, "页面加载失败：" + reason + "，已返回 Portal", Toast.LENGTH_LONG).show();
            loadPortalHome();
            return;
        }
        mainFrameFailed = true;
        hasUsablePortalPage = false;
        loadingOverlay.setVisibility(View.GONE);
        errorOverlay.setVisibility(View.VISIBLE);
        errorDetailText.setText("目标地址：" + portalEntryUrl + "\n原因：" + reason);
        errRetryBtn.requestFocus();
        scheduleBackoffRetry();
    }

    /**
     * T-01: Two-phase foreground reconnect with strictly single pending task.
     * Phase 1 (fast): 3s -> 6s -> 12s -> 24s.
     * Phase 2 (slow): 60s foreground interval while visible & interactive (stopped on pause/screen-off).
     */
    private void scheduleBackoffRetry() {
        cancelPendingRetry();
        if (isActivityPaused || isTvRoute404 || !isScreenInteractive()) return;

        final int delaySec;
        if (autoRetryCount < FAST_RETRY_LIMIT) {
            delaySec = RETRY_DELAYS_SEC[Math.min(autoRetryCount, RETRY_DELAYS_SEC.length - 1)];
            autoRetryCount += 1;
            errorRetryCountdown.setText("将在 " + delaySec + " 秒后自动重试（第 " + autoRetryCount + "/" + FAST_RETRY_LIMIT + " 次）...");
        } else {
            delaySec = SLOW_RETRY_DELAY_SEC;
            autoRetryCount += 1;
            int slowRound = autoRetryCount - FAST_RETRY_LIMIT;
            errorRetryCountdown.setText(
                "等待网络或服务端恢复中，每 " + SLOW_RETRY_DELAY_SEC + " 秒低频检测（第 " + slowRound + " 次，网络恢复后将立即重连）"
            );
        }

        pendingRetryTask = new Runnable() {
            @Override
            public void run() {
                pendingRetryTask = null;
                if (isActivityPaused || isTvRoute404 || !isScreenInteractive()) return;
                if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE) {
                    loadPortalHome();
                }
            }
        };
        mainHandler.postDelayed(pendingRetryTask, delaySec * 1000L);
    }

    private void cancelPendingRetry() {
        if (pendingRetryTask != null) {
            mainHandler.removeCallbacks(pendingRetryTask);
            pendingRetryTask = null;
        }
    }

    private void openSetupScreen(boolean finishSelf) {
        Intent i = new Intent(this, SetupActivity.class);
        startActivity(i);
        if (finishSelf) finish();
    }

    private String buildHostInfoJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("appVersion", BuildConfig.VERSION_NAME);
            o.put("sdkInt", Build.VERSION.SDK_INT);
            o.put("androidRelease", Build.VERSION.RELEASE);
            o.put("webViewPkg", WebViewCompat.getWebViewPackageInfo(this));
            o.put("chromeMajor", WebViewCompat.parseChromeMajor(detectedUa));
            o.put("keepScreenOn", Prefs.isKeepScreenOn(this));
            o.put("entryMode", Prefs.getEntryMode(this));
            o.put("lastTheme", Prefs.getLastTheme(this));
            o.put("serverUrl", portalBaseUrl);
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    private void pushHostInfoToPage() {
        if (webView == null || !onPortalOrigin) return;
        String json = buildHostInfoJson();
        String quoted = JSONObject.quote(json);
        webView.evaluateJavascript(
            "window.HomelabTV && window.HomelabTV.setHostInfo && window.HomelabTV.setHostInfo(" + quoted + ");",
            null
        );
    }

    private void showNativeSettingsDialog() {
        final boolean keepOn = Prefs.isKeepScreenOn(this);
        final String mode = Prefs.getEntryMode(this);
        String[] items = new String[] {
            "刷新当前页面",
            "返回 Homelab Portal 首页",
            "屏幕常亮：" + (keepOn ? "已开启（点击关闭）" : "已关闭（点击开启）"),
            "入口模式：" + ("full".equals(mode) ? "完整版 (/) → 切回 TV 兼容版" : "TV 兼容版 (/tv/) → 切为完整版"),
            "修改服务器地址",
            "客户端与 WebView 信息（v" + BuildConfig.VERSION_NAME + "）"
        };
        new AlertDialog.Builder(this)
            .setTitle("Homelab Portal TV · 客户端设置")
            .setItems(items, new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    if (which == 0) {
                        if (onPortalOrigin && !mainFrameFailed && webView != null) {
                            webView.evaluateJavascript("window.HomelabTV && window.HomelabTV.onHostKey && window.HomelabTV.onHostKey('refresh');", null);
                        } else {
                            autoRetryCount = 0;
                            loadPortalHome();
                        }
                    } else if (which == 1) {
                        autoRetryCount = 0;
                        loadPortalHome();
                    } else if (which == 2) {
                        boolean next = !Prefs.isKeepScreenOn(MainActivity.this);
                        Prefs.setKeepScreenOn(MainActivity.this, next);
                        applyKeepScreenOnFlag();
                        pushHostInfoToPage();
                        Toast.makeText(MainActivity.this, next ? "已开启屏幕常亮" : "已关闭屏幕常亮", Toast.LENGTH_SHORT).show();
                    } else if (which == 3) {
                        String nextMode = "full".equals(Prefs.getEntryMode(MainActivity.this)) ? "tv" : "full";
                        Prefs.setEntryMode(MainActivity.this, nextMode);
                        autoRetryCount = 0;
                        loadPortalHome();
                    } else if (which == 4) {
                        openSetupScreen(false);
                    } else if (which == 5) {
                        showAboutDialog();
                    }
                }
            })
            .setNegativeButton("关闭", null)
            .show();
    }

    private void showAboutDialog() {
        String msg = "应用版本：v" + BuildConfig.VERSION_NAME
            + "\nAndroid 系统：" + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
            + "\nWebView 包：" + WebViewCompat.getWebViewPackageInfo(this)
            + "\nChromium 主版本：" + WebViewCompat.parseChromeMajor(detectedUa)
            + "\n当前服务端：" + portalBaseUrl
            + "\n入口路径：" + portalEntryUrl;
        new AlertDialog.Builder(this)
            .setTitle("客户端与 WebView 诊断")
            .setMessage(msg)
            .setPositiveButton("确定", null)
            .show();
    }

    /* ==================== Remote Control D-Pad, Menu & Back Key Dispatch ==================== */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event == null) return super.dispatchKeyEvent(event);
        int code = event.getKeyCode();

        // When native error overlay is visible, allow Menu key to open native settings & Back to exit
        if (errorOverlay.getVisibility() == View.VISIBLE) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                if (code == KeyEvent.KEYCODE_MENU) {
                    showNativeSettingsDialog();
                    return true;
                }
                if (code == KeyEvent.KEYCODE_BACK) {
                    finish();
                    return true;
                }
            } else if (event.getAction() == KeyEvent.ACTION_UP && (code == KeyEvent.KEYCODE_MENU || code == KeyEvent.KEYCODE_BACK)) {
                return true;
            }
            return super.dispatchKeyEvent(event);
        }

        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            if (code == KeyEvent.KEYCODE_MENU) {
                handleMenuKey();
                return true;
            }
            if (code == KeyEvent.KEYCODE_BACK) {
                handleBackKey();
                return true;
            }
            // Forward D-Pad & OK keys cleanly to /tv/ JS engine when on Portal TV page
            if (onPortalOrigin && "tv".equals(Prefs.getEntryMode(this)) && webView != null) {
                String action = mapKeyCodeToTvAction(code);
                if (action != null) {
                    webView.evaluateJavascript(
                        "window.HomelabTV && window.HomelabTV.onHostKey && window.HomelabTV.onHostKey('" + action + "');",
                        null
                    );
                    return true;
                }
            }
        } else if (event.getAction() == KeyEvent.ACTION_UP) {
            if (code == KeyEvent.KEYCODE_MENU || code == KeyEvent.KEYCODE_BACK) {
                return true;
            }
            if (onPortalOrigin && "tv".equals(Prefs.getEntryMode(this)) && mapKeyCodeToTvAction(code) != null) {
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    /**
     * T-05: Unifies remote Menu key with /tv/ Obsidian Settings modal when Portal is live,
     * falling back to native settings dialog when offline, 404, or in full mode.
     */
    private void handleMenuKey() {
        if (webView != null && onPortalOrigin && !mainFrameFailed && "tv".equals(Prefs.getEntryMode(this))) {
            webView.evaluateJavascript(
                "(function(){ return (window.HomelabTV && window.HomelabTV.onHostKey) ? window.HomelabTV.onHostKey('menu') : 'fallback'; })()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (value != null && value.contains("handled")) {
                            return;
                        }
                        showNativeSettingsDialog();
                    }
                }
            );
            return;
        }
        showNativeSettingsDialog();
    }

    private String mapKeyCodeToTvAction(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP: return "up";
            case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                return "ok";
            default:
                return null;
        }
    }

    private void handleBackKey() {
        if (!onPortalOrigin && webView != null) {
            if (webView.canGoBack()) {
                webView.goBack();
            } else {
                loadPortalHome();
            }
            return;
        }
        if (webView != null && onPortalOrigin && "tv".equals(Prefs.getEntryMode(this))) {
            webView.evaluateJavascript(
                "(function(){ return (window.HomelabTV && window.HomelabTV.onHostKey) ? window.HomelabTV.onHostKey('back') : 'exit_ready'; })()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (value != null && value.contains("handled")) {
                            return;
                        }
                        handleHomeDoubleBackExit();
                    }
                }
            );
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        handleHomeDoubleBackExit();
    }

    private void handleHomeDoubleBackExit() {
        long now = System.currentTimeMillis();
        if (now - lastBackToastMs < 2200L) {
            finish();
        } else {
            lastBackToastMs = now;
            Toast.makeText(this, "再按一次返回键退出 Homelab Portal TV", Toast.LENGTH_SHORT).show();
        }
    }

    /* ==================== Narrow Origin-Checked JS Bridge ==================== */
    public final class PortalHostBridge {
        private boolean isAuthorizedPortalCall() {
            return onPortalOrigin && UrlValidator.isSameOrigin(currentLoadedUrl, portalBaseUrl);
        }

        @JavascriptInterface
        public String getHostInfo() {
            if (!isAuthorizedPortalCall()) return "{}";
            return buildHostInfoJson();
        }

        @JavascriptInterface
        public void openServerSetup() {
            if (!isAuthorizedPortalCall()) return;
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    openSetupScreen(false);
                }
            });
        }

        @JavascriptInterface
        public boolean toggleKeepScreenOn() {
            if (!isAuthorizedPortalCall()) return false;
            final boolean next = !Prefs.isKeepScreenOn(MainActivity.this);
            Prefs.setKeepScreenOn(MainActivity.this, next);
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    applyKeepScreenOnFlag();
                }
            });
            return next;
        }

        @JavascriptInterface
        public void reloadPortal() {
            if (!isAuthorizedPortalCall()) return;
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    autoRetryCount = 0;
                    loadPortalHome();
                }
            });
        }

        /**
         * T-06: Persists effective theme ("dark" | "light") and syncs Activity/WebView background
         * color immediately to reduce cold-start black/white flash on next launch.
         */
        @JavascriptInterface
        public void syncTheme(final String effectiveTheme) {
            if (!isAuthorizedPortalCall()) return;
            final String norm = "light".equals(effectiveTheme) ? "light" : "dark";
            Prefs.setLastTheme(MainActivity.this, norm);
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    applyThemeBackground(norm);
                }
            });
        }
    }
}
