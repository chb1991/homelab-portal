package com.chb1991.homelabportal.tv;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.Enumeration;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * First-launch and reconfigure D-Pad friendly server setup screen.
 * Splits Protocol + IP/Host (pre-filled with "192.168.") + Port (pre-filled with "5005")
 * for effortless TV remote control entry, plus 1-click LAN subnet discovery.
 */
public class SetupActivity extends Activity {

    private static final String DEFAULT_HOST_PREFIX = "192.168.";
    private static final String DEFAULT_PORT = "5005";

    private Button schemeBtn;
    private EditText hostInput;
    private EditText portInput;
    private Button entryModeBtn;
    private Button keepScreenOnBtn;
    private Button scanBtn;
    private Button testBtn;
    private Button saveBtn;
    private Button cancelBtn;
    private TextView statusText;
    private TextView envText;

    private String scheme = "http";
    private String entryMode = "tv";
    private boolean keepScreenOn = false;
    private volatile boolean testing = false;
    private volatile boolean scanning = false;
    private volatile ExecutorService scanPool = null;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_setup);

        schemeBtn = (Button) findViewById(R.id.schemeBtn);
        hostInput = (EditText) findViewById(R.id.serverHostInput);
        portInput = (EditText) findViewById(R.id.serverPortInput);
        entryModeBtn = (Button) findViewById(R.id.entryModeBtn);
        keepScreenOnBtn = (Button) findViewById(R.id.keepScreenOnBtn);
        scanBtn = (Button) findViewById(R.id.setupScanBtn);
        testBtn = (Button) findViewById(R.id.setupTestBtn);
        saveBtn = (Button) findViewById(R.id.setupSaveBtn);
        cancelBtn = (Button) findViewById(R.id.setupCancelBtn);
        statusText = (TextView) findViewById(R.id.setupStatusText);
        envText = (TextView) findViewById(R.id.setupEnvText);

        String savedUrl = Prefs.getServerUrl(this);
        if (savedUrl != null && !savedUrl.isEmpty()) {
            populateInputsFromUrl(savedUrl);
            cancelBtn.setVisibility(View.VISIBLE);
        } else if (BuildConfig.DEFAULT_SERVER_URL != null && !BuildConfig.DEFAULT_SERVER_URL.trim().isEmpty()) {
            populateInputsFromUrl(BuildConfig.DEFAULT_SERVER_URL.trim());
        } else {
            scheme = "http";
            hostInput.setText(DEFAULT_HOST_PREFIX);
            hostInput.setSelection(DEFAULT_HOST_PREFIX.length());
            portInput.setText(DEFAULT_PORT);
        }

        entryMode = Prefs.getEntryMode(this);
        keepScreenOn = Prefs.isKeepScreenOn(this);
        refreshOptionButtons();

        String wvPkg = WebViewCompat.getWebViewPackageInfo(this);
        envText.setText(
            "客户端 v" + BuildConfig.VERSION_NAME
            + " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
            + " · " + wvPkg
        );

        schemeBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                scheme = "http".equals(scheme) ? "https" : "http";
                refreshOptionButtons();
            }
        });

        entryModeBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                entryMode = "tv".equals(entryMode) ? "full" : "tv";
                refreshOptionButtons();
            }
        });

        keepScreenOnBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                keepScreenOn = !keepScreenOn;
                refreshOptionButtons();
            }
        });

        scanBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                runLanScan();
            }
        });

        testBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                runHealthTest();
            }
        });

        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String normalized = buildNormalizedUrlFromInputs();
                if (normalized == null) {
                    setStatus("请补全服务器 IP 地址与端口号（例如 192.168.x.x 与 5005）", true);
                    return;
                }
                stopLanScan();
                Prefs.setServerUrl(SetupActivity.this, normalized);
                Prefs.setEntryMode(SetupActivity.this, entryMode);
                Prefs.setKeepScreenOn(SetupActivity.this, keepScreenOn);
                Intent intent = new Intent(SetupActivity.this, MainActivity.class);
                intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                intent.putExtra(MainActivity.EXTRA_RELOAD_PORTAL, true);
                startActivity(intent);
                finish();
            }
        });

        cancelBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                stopLanScan();
                finish();
            }
        });

        hostInput.requestFocus();
    }

    @Override
    protected void onDestroy() {
        stopLanScan();
        super.onDestroy();
    }

    private void populateInputsFromUrl(String rawUrl) {
        String normalized = UrlValidator.normalizeServerBase(rawUrl);
        if (normalized == null) {
            scheme = "http";
            hostInput.setText(DEFAULT_HOST_PREFIX);
            hostInput.setSelection(DEFAULT_HOST_PREFIX.length());
            portInput.setText(DEFAULT_PORT);
            return;
        }
        try {
            Uri uri = Uri.parse(normalized);
            String s = uri.getScheme();
            scheme = "https".equalsIgnoreCase(s) ? "https" : "http";
            String h = uri.getHost() != null ? uri.getHost() : DEFAULT_HOST_PREFIX;
            int p = uri.getPort();
            hostInput.setText(h);
            hostInput.setSelection(h.length());
            portInput.setText(p > 0 ? String.valueOf(p) : ("https".equals(scheme) ? "" : DEFAULT_PORT));
        } catch (Exception ignored) {
            scheme = "http";
            hostInput.setText(DEFAULT_HOST_PREFIX);
            hostInput.setSelection(DEFAULT_HOST_PREFIX.length());
            portInput.setText(DEFAULT_PORT);
        }
    }

    private String buildNormalizedUrlFromInputs() {
        String rawHost = hostInput.getText().toString().trim();
        String rawPort = portInput.getText().toString().trim();
        if (rawHost.isEmpty() || rawHost.endsWith(".")) {
            return null;
        }
        String lower = rawHost.toLowerCase(Locale.US);
        String combined;
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            combined = rawHost;
        } else {
            combined = scheme + "://" + rawHost;
            if (!rawPort.isEmpty() && !rawHost.contains(":")) {
                combined = combined + ":" + rawPort;
            }
        }
        return UrlValidator.normalizeServerBase(combined);
    }

    private void refreshOptionButtons() {
        schemeBtn.setText("https".equals(scheme) ? "https://" : "http://");
        entryModeBtn.setText(
            "full".equals(entryMode)
                ? "入口模式：完整版 Web (/)"
                : "入口模式：TV 兼容版 (/tv/)"
        );
        keepScreenOnBtn.setText("屏幕常亮：" + (keepScreenOn ? "开启" : "关闭"));
    }

    private void setStatus(final String msg, final boolean isError) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                statusText.setText(msg);
                statusText.setTextColor(isError ? 0xFFFF838E : 0xFF5EE8B8);
            }
        });
    }

    private void stopLanScan() {
        scanning = false;
        ExecutorService pool = scanPool;
        scanPool = null;
        if (pool != null) {
            try {
                pool.shutdownNow();
            } catch (Throwable ignored) {}
        }
    }

    private String detectLocalLanPrefix() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (ip != null) {
                            int lastDot = ip.lastIndexOf('.');
                            if (lastDot > 0) {
                                return ip.substring(0, lastDot + 1);
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private void runLanScan() {
        if (scanning) return;
        final String prefix = detectLocalLanPrefix();
        if (prefix == null) {
            setStatus("未检测到电视的局域网 IPv4 地址，请手动补全 IP 地址", true);
            return;
        }
        String rawPort = portInput.getText().toString().trim();
        int parsedPort = 5005;
        if (!rawPort.isEmpty()) {
            try {
                int v = Integer.parseInt(rawPort);
                if (v >= 1 && v <= 65535) parsedPort = v;
            } catch (NumberFormatException ignored) {}
        }
        final int scanPort = parsedPort;
        scanning = true;
        setStatus("正在扫描当前网段 " + prefix + "1–254:" + scanPort + " 上的 Homelab Portal...", false);

        new Thread(new Runnable() {
            @Override
            public void run() {
                final AtomicBoolean found = new AtomicBoolean(false);
                ExecutorService pool = Executors.newFixedThreadPool(32);
                scanPool = pool;
                try {
                    for (int host = 1; host <= 254; host++) {
                        final String candidateIp = prefix + host;
                        pool.submit(new Runnable() {
                            @Override
                            public void run() {
                                if (!scanning || found.get()) return;
                                String ver = probePortalVersion(candidateIp, scanPort, 380, 550);
                                if (ver != null && found.compareAndSet(false, true)) {
                                    scanning = false;
                                    final String foundVer = ver;
                                    mainHandler.post(new Runnable() {
                                        @Override
                                        public void run() {
                                            scheme = "http";
                                            hostInput.setText(candidateIp);
                                            hostInput.setSelection(candidateIp.length());
                                            portInput.setText(String.valueOf(scanPort));
                                            refreshOptionButtons();
                                            setStatus(
                                                "已自动发现 Homelab Portal v" + foundVer
                                                + " (" + candidateIp + ":" + scanPort + ")，请点击「保存并进入」",
                                                false
                                            );
                                            saveBtn.requestFocus();
                                        }
                                    });
                                }
                            }
                        });
                    }
                    pool.shutdown();
                    pool.awaitTermination(8, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                } finally {
                    if (!found.get() && scanning) {
                        setStatus(
                            "未在当前网段 " + prefix + "0/24:" + scanPort
                            + " 发现服务（若电视连在旁路由 Wi-Fi，请直接补全主路由网段 IP 后保存）",
                            true
                        );
                    }
                    stopLanScan();
                }
            }
        }, "portal-tv-lan-scan").start();
    }

    private String probePortalVersion(String ip, int port, int connectMs, int readMs) {
        HttpURLConnection conn = null;
        try {
            URL u = new URL("http://" + ip + ":" + port + "/api/health");
            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(connectMs);
            conn.setReadTimeout(readMs);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Accept", "application/json");
            if (conn.getResponseCode() != 200) return null;
            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            int total = 0;
            while ((line = br.readLine()) != null && total < 2048) {
                sb.append(line);
                total += line.length();
            }
            br.close();
            JSONObject json = new JSONObject(sb.toString());
            if ("homelab-portal".equals(json.optString("app", ""))) {
                return json.optString("version", "未知");
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    private void runHealthTest() {
        if (testing) return;
        final String normalized = buildNormalizedUrlFromInputs();
        if (normalized == null) {
            setStatus("请补全服务器 IP 地址与端口号（例如 192.168.x.x 与 5005）", true);
            return;
        }
        testing = true;
        setStatus("正在测试连接 " + normalized + "/api/health ...", false);

        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                long t0 = System.currentTimeMillis();
                try {
                    URL u = new URL(normalized + "/api/health");
                    conn = (HttpURLConnection) u.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(4500);
                    conn.setReadTimeout(4500);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("Accept", "application/json");
                    conn.setRequestProperty("User-Agent", "HomelabPortalTV/" + BuildConfig.VERSION_NAME);
                    int code = conn.getResponseCode();
                    long rtt = System.currentTimeMillis() - t0;
                    if (code >= 200 && code < 300) {
                        InputStream is = conn.getInputStream();
                        BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        int total = 0;
                        while ((line = br.readLine()) != null && total < 8192) {
                            sb.append(line);
                            total += line.length();
                        }
                        br.close();
                        JSONObject json = new JSONObject(sb.toString());
                        String ver = json.optString("version", "未知");
                        String app = json.optString("app", "");
                        if ("homelab-portal".equals(app) || json.optBoolean("ok", false)) {
                            boolean hasTvRoute = checkTvRouteAvailable(normalized);
                            if (hasTvRoute) {
                                setStatus("连接成功！Homelab Portal v" + ver + "（已支持 /tv/ 专属页，耗时 " + rtt + "ms），请点击「保存并进入」", false);
                            } else {
                                setStatus("连接成功！Homelab Portal v" + ver + "（耗时 " + rtt + "ms），当前服务端未含 /tv/ 页，可切为「完整版 (/)」直接测试", false);
                            }
                        } else {
                            setStatus("目标端口可访问（HTTP " + code + "），但未识别到 Homelab Portal 响应", true);
                        }
                    } else {
                        setStatus("连接失败：服务端返回 HTTP " + code + "（耗时 " + rtt + "ms）", true);
                    }
                } catch (Exception ex) {
                    String errName = ex.getClass().getSimpleName();
                    String msg = ex.getMessage();
                    setStatus("连接失败：" + errName + (msg != null && !msg.isEmpty() ? (" · " + msg) : ""), true);
                } finally {
                    if (conn != null) conn.disconnect();
                    testing = false;
                }
            }
        }, "portal-tv-health-test").start();
    }

    private boolean checkTvRouteAvailable(String normalizedBase) {
        HttpURLConnection tvConn = null;
        try {
            URL u = new URL(normalizedBase + "/tv/");
            tvConn = (HttpURLConnection) u.openConnection();
            tvConn.setRequestMethod("GET");
            tvConn.setConnectTimeout(3000);
            tvConn.setReadTimeout(3000);
            tvConn.setInstanceFollowRedirects(false);
            tvConn.setRequestProperty("User-Agent", "HomelabPortalTV/" + BuildConfig.VERSION_NAME);
            int code = tvConn.getResponseCode();
            return code >= 200 && code < 400;
        } catch (Exception ignored) {
            return false;
        } finally {
            if (tvConn != null) tvConn.disconnect();
        }
    }
}
