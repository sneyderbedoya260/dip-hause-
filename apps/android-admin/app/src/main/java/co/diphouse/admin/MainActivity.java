package co.diphouse.admin;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

/**
 * Dip House Admin: envoltorio del panel de administración.
 * - Solo abre {@link BuildConfig#BASE_URL} y únicamente rutas /admin (y los recursos que necesita).
 * - Se identifica ante el servidor con «DipHouseAdmin/x.y»; el servidor rechaza ahí a empleados y clientes.
 */
public class MainActivity extends Activity {
    private static final String BASE = BuildConfig.BASE_URL;
    private static final String HOST = Uri.parse(BASE).getHost();
    private static final String START = BASE + "/admin";
    private static final int REQ_FILE = 1, REQ_STORAGE = 2;

    private WebView web;
    private ProgressBar bar;
    private ValueCallback<Uri[]> filePicker;
    private String pendingDownload[]; // url, userAgent, contentDisposition, mime
    private boolean failed;

    @SuppressLint({"SetJavaScriptEnabled"})
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0A0A0A);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0A0A0A);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        root.addView(bar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 8));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setGeolocationEnabled(false);
        s.setUserAgentString(s.getUserAgentString().replace("; wv", "") + " DipHouseAdmin/" + BuildConfig.VERSION_NAME);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return route(r.getUrl()); }
            @Override public void onPageStarted(WebView v, String url, Bitmap f) { failed = false; bar.setVisibility(View.VISIBLE); }
            @Override public void onPageFinished(WebView v, String url) { bar.setVisibility(View.GONE); CookieManager.getInstance().flush(); }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) { failed = true; showOffline(); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int p) { bar.setProgress(p); }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (filePicker != null) filePicker.onReceiveValue(null);
                filePicker = cb;
                try { startActivityForResult(p.createIntent(), REQ_FILE); }
                catch (Exception e) { filePicker = null; Toast.makeText(MainActivity.this, "No se pudo abrir el selector de archivos", Toast.LENGTH_LONG).show(); return false; }
                return true;
            }
        });
        web.setDownloadListener((url, ua, cd, mime, len) -> download(url, ua, cd, mime));

        if (b != null) web.restoreState(b); else web.loadUrl(START);
    }

    /** Decide qué se abre dentro de la app. Todo lo demás (sitio de clientes, enlaces externos) no entra. */
    private boolean route(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme();
        if (!scheme.equals("https")) { openExternal(u); return true; }
        if (!HOST.equalsIgnoreCase(u.getHost())) { openExternal(u); return true; }
        String p = u.getPath() == null ? "" : u.getPath();
        boolean ok = p.equals("/admin") || p.startsWith("/admin/") || p.startsWith("/api/") || p.startsWith("/_next/");
        if (!ok) { web.loadUrl(START); return true; } // la web de clientes no se muestra en esta app
        return false;
    }

    private void openExternal(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
    }

    private void showOffline() {
        boolean net = online();
        String msg = net ? "No se pudo cargar el panel. Intenta de nuevo en un momento." : "Sin conexión a internet.";
        String html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>"
            + "<body style='background:#0a0a0a;color:#fff;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:24px'>"
            + "<h2 style='color:#f5c518;margin:0 0 8px'>Dip House Admin</h2><p style='opacity:.8'>" + msg + "</p>"
            + "<a href='" + START + "' style='margin-top:18px;background:#f5c518;color:#000;padding:12px 28px;border-radius:10px;text-decoration:none;font-weight:bold'>Reintentar</a>"
            + "</body></html>";
        web.loadDataWithBaseURL(START, html, "text/html", "utf-8", null);
    }

    private boolean online() {
        ConnectivityManager c = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        return c != null && c.getActiveNetworkInfo() != null && c.getActiveNetworkInfo().isConnected();
    }

    /** Descarga de reportes (Excel/PDF) con la sesión del administrador. */
    private void download(String url, String ua, String cd, String mime) {
        Uri u = Uri.parse(url);
        if (!"https".equals(u.getScheme()) || !HOST.equalsIgnoreCase(u.getHost())) { Toast.makeText(this, "Descarga no permitida", Toast.LENGTH_LONG).show(); return; }
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            pendingDownload = new String[]{url, ua, cd, mime};
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
            return;
        }
        try {
            String name = URLUtil.guessFileName(url, cd, mime);
            DownloadManager.Request r = new DownloadManager.Request(u);
            r.setMimeType(mime);
            String ck = CookieManager.getInstance().getCookie(url);
            if (ck != null) r.addRequestHeader("Cookie", ck);
            r.addRequestHeader("User-Agent", ua);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, "Descargando " + name + " (carpeta Descargas)", Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Toast.makeText(this, "No se pudo descargar el archivo", Toast.LENGTH_LONG).show();
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == REQ_STORAGE && pendingDownload != null) {
            String[] d = pendingDownload; pendingDownload = null;
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) download(d[0], d[1], d[2], d[3]);
            else Toast.makeText(this, "Sin permiso para guardar en Descargas", Toast.LENGTH_LONG).show();
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code != REQ_FILE) { super.onActivityResult(code, result, data); return; }
        if (filePicker != null) {
            filePicker.onReceiveValue(result == RESULT_OK ? WebChromeClient.FileChooserParams.parseResult(result, data) : null);
            filePicker = null;
        }
    }

    @Override public void onBackPressed() {
        if (web.canGoBack() && !failed) web.goBack(); else super.onBackPressed();
    }
    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); web.saveState(o); }
    @Override protected void onPause() { CookieManager.getInstance().flush(); web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
