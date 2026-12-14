package com.chb1991.homelabportal.tv;

import android.app.Activity;
import android.content.Intent;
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
import java.net.URL;

/**
 * First-launch and reconfigure D-Pad friendly server setup screen.
 * Tests /api/health before saving and displays device/WebView capability info.
 */
public class SetupActivity extends Activity {

    private EditText urlInput;
    private Button entryModeBtn;
    private Button keepScreenOnBtn;
    private Button testBtn;
    private Button saveBtn;
    private Button cancelBtn;
    private TextView statusText;
    private TextView envText;

    private String entryMode = "tv";
    private boolean keepScreenOn = false;
    private boolean testing = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_setup);

        urlInput = (EditText) findViewById(R.id.serverUrlInput);
        entryModeBtn = (Button) findViewById(R.id.entryModeBtn);
        keepScreenOnBtn = (Button) findViewById(R.id.keepScreenOnBtn);
        testBtn = (Button) findViewById(R.id.setupTestBtn);
        saveBtn = (Button) findViewById(R.id.setupSaveBtn);
        cancelBtn = (Button) findViewById(R.id.setupCancelBtn);
        statusText = (TextView) findViewById(R.id.setupStatusText);
        envText = (TextView) findViewById(R.id.setupEnvText);

        String savedUrl = Prefs.getServerUrl(this);
        if (savedUrl != null && !savedUrl.isEmpty()) {
            urlInput.setText(savedUrl);
            urlInput.setSelection(savedUrl.length());
            cancelBtn.setVisibility(View.VISIBLE);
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

        testBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                runHealthTest(false);
            }
        });

        saveBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String normalized = UrlValidator.normalizeServerBase(urlInput.getText().toString());
                if (normalized == null) {
                    setStatus("地址格式无效，请输入如 http://192.168.1.100:5005 的 HTTP/HTTPS 地址", true);
                    return;
                }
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
                finish();
            }
        });

        urlInput.requestFocus();
    }

    private void refreshOptionButtons() {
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

    private void runHealthTest(final boolean saveOnOk) {
        if (testing) return;
        final String normalized = UrlValidator.normalizeServerBase(urlInput.getText().toString());
        if (normalized == null) {
            setStatus("地址格式无效，请输入完整的 IP/域名与端口（支持 HTTP/HTTPS）", true);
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
