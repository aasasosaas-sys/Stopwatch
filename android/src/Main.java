package io.github.aasasosaas_sys.benkyoquest;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/** The game itself is the web page, so it is updated without a new APK. This shell adds what a page cannot do:
 *  the screen's refresh rate and brightness, keeping it awake, turning it sideways and hiding the system bars. */
public class Main extends Activity {
    static final String HOST = "aasasosaas-sys.github.io", PATH = "/Stopwatch/", HOME = "https://" + HOST + PATH;
    FrameLayout root;
    WebView web;
    PermissionRequest asked;
    boolean bars = true;
    int gone;
    long goneAt;

    static boolean ours(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith(PATH);
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams p = getWindow().getAttributes();
            p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(p);
        }
        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()), k = in.getInsets(WindowInsets.Type.ime());
                if (bars) v.setPadding(s.left, s.top, s.right, Math.max(s.bottom, k.bottom)); else v.setPadding(0, 0, 0, k.bottom);
                return WindowInsets.CONSUMED;
            }
            if (bars) v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom()); else v.setPadding(0, 0, 0, 0);
            return in.consumeSystemWindowInsets();
        });
        setContentView(root);
        open();
    }

    void open() {
        web = new WebView(this);
        root.removeAllViews();
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "QuestApp");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (ours(r.getUrl())) return false;
                String k = r.getUrl().getScheme();
                if ("https".equals(k) || "http".equals(k) || "mailto".equals(k)) try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception e) { }
                return true;   // only our own page may run in here
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (!r.isForMainFrame()) return;
                v.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='font-family:sans-serif;text-align:center;padding:35vh 24px 0;color:#444'><p>つながりませんでした。電波を確認してください。</p>"
                    + "<a href='" + HOME + "' style='display:inline-block;padding:14px 28px;border-radius:24px;background:#ff9500;color:#fff;text-decoration:none'>もう一度</a>", "text/html", "utf-8", null);
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if (v != web) return true;
                root.removeView(v); v.destroy(); look(0, -1f); screen(false); full(false);
                long t = System.currentTimeMillis();
                if (t - goneAt > 300000) gone = 0;
                goneAt = t;
                if (++gone > 3) { web = null; finish(); } else open();   // start again instead of closing the app, but not forever
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) {
                boolean cam = false;
                for (String x : r.getResources()) cam |= PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x);
                if (!cam || !HOST.equals(r.getOrigin().getHost())) { r.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { allow(r); return; }
                if (asked != null) asked.deny();
                asked = r;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
            }
        });
        web.loadUrl(HOME);
    }

    static void allow(PermissionRequest r) { r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] got) {
        PermissionRequest r = asked;
        asked = null;
        if (r == null) return;
        if (got.length > 0 && got[0] == PackageManager.PERMISSION_GRANTED) allow(r); else r.deny();
    }

    @Override protected void onPause() { super.onPause(); if (web != null) web.onPause(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() { root.removeAllViews(); if (web != null) web.destroy(); super.onDestroy(); }

    @Override public void onBackPressed() {   // the page closes its open sheet or the camera clock; with nothing open the app goes to the background
        if (web == null) { finish(); return; }
        web.evaluateJavascript("window.questBack ? !!questBack() : false", v -> { if (!"true".equals(v)) moveTaskToBack(true); });
    }

    /** hz: 0 normal, 1 the slowest the screen has. light: -1 the phone's own setting, else 0-1 */
    void look(int hz, float light) {
        WindowManager.LayoutParams p = getWindow().getAttributes();
        p.screenBrightness = light;
        int id = 0;
        if (hz == 1) {
            Display d = getWindowManager().getDefaultDisplay();
            Display.Mode now = d.getMode(), low = now;
            for (Display.Mode m : d.getSupportedModes())
                if (m.getPhysicalWidth() == now.getPhysicalWidth() && m.getPhysicalHeight() == now.getPhysicalHeight() && m.getRefreshRate() < low.getRefreshRate()) low = m;
            id = low.getModeId();
        }
        p.preferredDisplayModeId = id;
        getWindow().setAttributes(p);
    }

    void screen(boolean awake) {
        if (awake) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    void full(boolean on) {
        bars = !on;
        root.setBackgroundColor(on ? Color.BLACK : Color.WHITE);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (on) c.hide(WindowInsets.Type.systemBars()); else c.show(WindowInsets.Type.systemBars());
            }
        } else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | (on ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR));
        root.requestApplyInsets();
    }

    class Bridge {
        @JavascriptInterface public int version() { return 1; }
        @JavascriptInterface public void awake(boolean on) { runOnUiThread(() -> screen(on)); }
        @JavascriptInterface public void look(int hz, float light) { float l = light < 0 ? -1f : Math.max(.01f, Math.min(1f, light)); runOnUiThread(() -> Main.this.look(hz, l)); }
        @JavascriptInterface public void full(boolean on) { runOnUiThread(() -> Main.this.full(on)); }
        @JavascriptInterface public void turn(String k) {
            int o = "land".equals(k) ? ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE : "land2".equals(k) ? ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE : "side".equals(k) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
            runOnUiThread(() -> setRequestedOrientation(o));
        }
        @JavascriptInterface public void share(String text) {
            Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
            runOnUiThread(() -> startActivity(Intent.createChooser(i, null)));
        }
    }
}
