package com.chb1991.homelabportal.tv;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.WebView;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Inspects Android System WebView package and Chromium engine capability safely on API 23+.
 */
public final class WebViewCompat {
    private static final Pattern CHROME_VER_RE = Pattern.compile("Chrome/(\\d+)", Pattern.CASE_INSENSITIVE);

    private WebViewCompat() {}

    public static String getWebViewPackageInfo(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PackageInfo pkg = WebView.getCurrentWebViewPackage();
                if (pkg != null) {
                    return pkg.packageName + " " + pkg.versionName;
                }
            } catch (Throwable ignored) {}
        }
        String[] candidates = new String[] {
            "com.google.android.webview",
            "com.android.webview",
            "com.android.chrome"
        };
        PackageManager pm = ctx.getPackageManager();
        for (String name : candidates) {
            try {
                PackageInfo info = pm.getPackageInfo(name, 0);
                if (info != null) {
                    return info.packageName + " " + info.versionName;
                }
            } catch (Exception ignored) {}
        }
        return "System WebView (API " + Build.VERSION.SDK_INT + ")";
    }

    public static int parseChromeMajor(String userAgent) {
        if (userAgent == null) return 0;
        Matcher m = CHROME_VER_RE.matcher(userAgent);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (NumberFormatException ignored) {}
        }
        return 0;
    }
}
