package app.unlitfallows;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Vibrator;
import android.util.Log;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * The game is a web app (assets/web, three.js) running full screen in a WebView. This activity
 *  - serves assets/web on a secure https origin (modules, fetch and WebGL all work, no network);
 *  - keeps the game full screen in landscape with the system bars hidden (immersive);
 *  - asks for a 60 Hz display mode (the game caps itself at 60 fps, which judders on a 90 Hz panel);
 *  - passes the camera cut-out's safe insets to the page as the CSS variables --cut-t/r/b/l (px);
 *  - sends the back button and pause/resume to the game (window.game.onBack / onPause / onResume);
 *  - exposes AndroidBridge.vibrate(ms) and AndroidBridge.quit().
 */
public class MainActivity extends Activity {
    private static final String TAG = "UnlitFallows";
    static final String ORIGIN = "https://appassets.androidplatform.net";

    private static final Map<String, String> TYPES = new HashMap<String, String>();
    static {
        TYPES.put("html", "text/html");
        TYPES.put("js", "text/javascript");
        TYPES.put("mjs", "text/javascript");
        TYPES.put("css", "text/css");
        TYPES.put("json", "application/json");
        TYPES.put("glb", "model/gltf-binary");
        TYPES.put("png", "image/png");
        TYPES.put("jpg", "image/jpeg");
        TYPES.put("webp", "image/webp");
        TYPES.put("svg", "image/svg+xml");
        TYPES.put("ogg", "audio/ogg");
        TYPES.put("mp3", "audio/mpeg");
        TYPES.put("wav", "audio/wav");
        TYPES.put("woff2", "font/woff2");
    }

    private WebView web;
    /** The display cut-out's safe insets in CSS px (top, right, bottom, left); pushed to the page whenever they change. */
    private final float[] cut = new float[4];
    private boolean pageReady;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        drawUnderCutout(w);
        prefer60Hz(w, getWindowManager().getDefaultDisplay());

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0D0B14);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serveAsset(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !url.startsWith(ORIGIN); // the game never leaves its own pages
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                pushCutout();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i(TAG, m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        setContentView(web);
        w.getDecorView().setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                readCutout(in);
                return v.onApplyWindowInsets(in);
            }
        });
        hideSystemBars();
        web.loadUrl(ORIGIN + "/index.html");
    }

    /** Use the whole screen, the camera cut-out's strip included (API 28+; set by reflection because the shell compiles against API 23). */
    private static void drawUnderCutout(Window w) {
        try {
            WindowManager.LayoutParams lp = w.getAttributes();
            WindowManager.LayoutParams.class.getField("layoutInDisplayCutoutMode").setInt(lp, 1 /* SHORT_EDGES */);
            w.setAttributes(lp);
        } catch (Exception ignored) { }
    }

    /**
     * On a 90/120 Hz panel, ask for the 60 Hz mode at the same resolution, else a mode whose rate is a
     * multiple of 60 (each game frame then lasts a whole number of refreshes). Display.Mode and
     * preferredDisplayModeId are API 23. With no such mode, the system's choice stands.
     */
    private static void prefer60Hz(Window w, Display d) {
        try {
            Display.Mode now = d.getMode(), best = null;
            for (Display.Mode m : d.getSupportedModes()) {
                if (m.getPhysicalWidth() != now.getPhysicalWidth() || m.getPhysicalHeight() != now.getPhysicalHeight()) continue;
                float r = m.getRefreshRate(), k = Math.round(r / 60f);
                if (k < 1 || Math.abs(r - 60f * k) > 1.5f) continue; // 60, 120, 180, 240 Hz (59.94 included)
                if (best == null || r < best.getRefreshRate()) best = m;
            }
            if (best == null || best.getModeId() == now.getModeId()) return;
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.preferredDisplayModeId = best.getModeId();
            w.setAttributes(lp);
            Log.i(TAG, "display mode " + now.getRefreshRate() + " Hz -> " + best.getRefreshRate() + " Hz");
        } catch (Exception e) {
            Log.w(TAG, "could not choose a display mode", e);
        }
    }

    /** Reads WindowInsets.getDisplayCutout() (API 28, by reflection) into cut[] as CSS px. */
    private void readCutout(WindowInsets in) {
        float[] next = new float[4];
        try {
            Object dc = WindowInsets.class.getMethod("getDisplayCutout").invoke(in);
            if (dc != null) {
                String[] sides = { "getSafeInsetTop", "getSafeInsetRight", "getSafeInsetBottom", "getSafeInsetLeft" };
                float density = getResources().getDisplayMetrics().density;
                for (int i = 0; i < 4; i++) next[i] = ((Integer) dc.getClass().getMethod(sides[i]).invoke(dc)) / density;
            }
        } catch (Exception ignored) { } // before API 28 there is no cut-out to keep clear of
        boolean changed = false;
        for (int i = 0; i < 4; i++) if (Math.abs(next[i] - cut[i]) > 0.5f) { cut[i] = next[i]; changed = true; }
        if (changed) pushCutout();
    }

    /** Sets --cut-t/r/b/l on the page's root element (game.css folds them into its safe edges). */
    private void pushCutout() {
        if (!pageReady || web == null) return;
        String[] names = { "t", "r", "b", "l" };
        StringBuilder js = new StringBuilder("(function(s){");
        for (int i = 0; i < 4; i++) js.append("s.setProperty('--cut-").append(names[i]).append("','").append(Math.round(cut[i])).append("px');");
        js.append("})(document.documentElement.style)");
        call(js.toString());
    }

    private void hideSystemBars() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private WebResourceResponse serveAsset(Uri url) {
        if (!url.toString().startsWith(ORIGIN + "/")) return null;
        String path = url.getPath();
        if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
        if (path.contains("..")) return notFound();
        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
        String type = TYPES.containsKey(ext) ? TYPES.get(ext) : "application/octet-stream";
        try {
            InputStream in = getAssets().open("web" + path);
            WebResourceResponse r = new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, in);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "no-cache");
            h.put("Access-Control-Allow-Origin", ORIGIN);
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
    }

    private void call(String js) {
        web.evaluateJavascript(js, null);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.game && window.game.onBack && window.game.onBack())", new ValueCallback<String>() {
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        call("window.game && window.game.onPause && window.game.onPause()");
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        hideSystemBars();
        call("window.game && window.game.onResume && window.game.onResume()");
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /** window.AndroidBridge */
    class Bridge {
        @JavascriptInterface
        public void vibrate(int ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v != null && ms > 0) v.vibrate(Math.min(ms, 400));
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void quit() {
            runOnUiThread(new Runnable() { public void run() { finish(); } });
        }
    }
}
