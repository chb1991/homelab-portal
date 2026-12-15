package com.chb1991.homelabportal.tv;

import android.net.Uri;

import java.util.Locale;

/**
 * Strict URL validation and origin comparison for WebView navigation security.
 */
public final class UrlValidator {
    private UrlValidator() {}

    /**
     * Normalizes user-entered server URL to "scheme://host[:port]" (no trailing slash).
     * Rejects non-HTTP(S) schemes, empty hosts, userinfo, and control characters.
     */
    public static String normalizeServerBase(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c <= 0x20 || c == 0x7F) return null;
        }
        if (!s.toLowerCase(Locale.US).startsWith("http://") && !s.toLowerCase(Locale.US).startsWith("https://")) {
            s = "http://" + s;
        }
        Uri uri;
        try {
            uri = Uri.parse(s);
        } catch (Exception e) {
            return null;
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (scheme == null || host == null || host.trim().isEmpty()) return null;
        scheme = scheme.toLowerCase(Locale.US);
        if (!"http".equals(scheme) && !"https".equals(scheme)) return null;
        if (uri.getUserInfo() != null) return null;
        int port = uri.getPort();
        if (port == 0 || port < -1 || port > 65535) return null;

        String hostFormatted = host.contains(":") && !host.startsWith("[") ? ("[" + host + "]") : host;
        if (port > 0) {
            return scheme + "://" + hostFormatted + ":" + port;
        }
        return scheme + "://" + hostFormatted;
    }

    public static boolean isAllowedWebUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String lower = rawUrl.trim().toLowerCase(Locale.US);
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) return false;
        try {
            Uri u = Uri.parse(rawUrl);
            String host = u.getHost();
            return host != null && !host.trim().isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    public static String extractOrigin(String rawUrl) {
        if (!isAllowedWebUrl(rawUrl)) return "";
        try {
            Uri u = Uri.parse(rawUrl);
            String scheme = u.getScheme().toLowerCase(Locale.US);
            String host = u.getHost().toLowerCase(Locale.US);
            int port = u.getPort();
            int effPort = port > 0 ? port : ("https".equals(scheme) ? 443 : 80);
            return scheme + "://" + host + ":" + effPort;
        } catch (Exception e) {
            return "";
        }
    }

    public static boolean isSameOrigin(String urlA, String urlB) {
        String oa = extractOrigin(urlA);
        String ob = extractOrigin(urlB);
        return !oa.isEmpty() && oa.equals(ob);
    }
}
