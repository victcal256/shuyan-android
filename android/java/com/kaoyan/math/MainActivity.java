package com.kaoyan.math;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

public class MainActivity extends Activity {

    private static final int LIGHT_BG = 0xFFF5F5F8;
    private static final int DARK_BG = 0xFF101522;
    private static final String ASSET_PAGE = "file:///android_asset/index.html";

    private WebView web;
    private DeepSeekAssistant ai;
    private NotebookExport notebook;
    private QrSync qrSync;
    private StudyStore studyStore;
    private AppUpdates updates;
    private boolean darkTheme = false;
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

        web = new WebView(this);
        ai = new DeepSeekAssistant(this, new DeepSeekAssistant.Sink() {
            @Override public void accept(org.json.JSONObject event) { postAiEvent(event); }
        });
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);
        s.setLoadsImagesAutomatically(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setBackgroundColor(LIGHT_BG);
        web.setVerticalScrollBarEnabled(false);
        web.setWebChromeClient(new AppChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return !ASSET_PAGE.equals(url) && !url.startsWith(ASSET_PAGE + "#");
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                syncThemeFromPage();
            }
        });
        notebook = new NotebookExport(this, new NotebookExport.Sink() {
            @Override public void event(final String token, final String status) {
                runOnUiThread(new Runnable() { @Override public void run() {
                    if(web == null || isDestroyed()) return;
                    String url = web.getUrl();
                    if(url != null && (ASSET_PAGE.equals(url) || url.startsWith(ASSET_PAGE + "#")))
                        web.evaluateJavascript("window.__notebookExportEvent && window.__notebookExportEvent(" +
                            org.json.JSONObject.quote(token) + "," + org.json.JSONObject.quote(status) + ")", null);
                }});
            }
        });
        qrSync = new QrSync(this, web).install();
        studyStore = new StudyStore(this);
        updates = new AppUpdates(this);
        web.addJavascriptInterface(new Bridge(), "Native");

        // Account for system bars on all sides (including landscape cutouts).
        web.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int left, top, right, bottom;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets i = insets.getInsets(
                            WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    left = i.left;
                    top = i.top;
                    right = i.right;
                    bottom = i.bottom;
                } else {
                    left = insets.getSystemWindowInsetLeft();
                    top = insets.getSystemWindowInsetTop();
                    right = insets.getSystemWindowInsetRight();
                    bottom = insets.getSystemWindowInsetBottom();
                }
                if (v.getPaddingLeft() != left || v.getPaddingTop() != top ||
                        v.getPaddingRight() != right || v.getPaddingBottom() != bottom) {
                    v.setPadding(left, top, right, bottom);
                }
                return insets;
            }
        });

        setContentView(web, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        applyBars(false);

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new android.window.OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            goBackInPage();
                        }
                    });
        }

        if (state == null || web.restoreState(state) == null) {
            web.loadUrl(ASSET_PAGE);
        }
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config);
        if (web != null) web.evaluateJavascript("window.__systemTheme && window.__systemTheme()", null);
    }

    private void postAiEvent(org.json.JSONObject event) {
        // Pass data as quoted JSON, never as script source supplied by the server.
        final String quoted = org.json.JSONObject.quote(event.toString()).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (web == null || isDestroyed()) return;
                String url = web.getUrl();
                if (url != null && (ASSET_PAGE.equals(url) || url.startsWith(ASSET_PAGE + "#")))
                    web.evaluateJavascript("window.__deepSeekEvent && window.__deepSeekEvent(JSON.parse(" + quoted + "))", null);
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, android.content.Intent data) {
        if (qrSync != null && qrSync.onActivityResult(requestCode, resultCode, data)) return;
        if (notebook != null && notebook.onActivityResult(requestCode, resultCode, data)) return;
        if (updates != null && updates.onActivityResult(requestCode)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        if (qrSync != null) qrSync.dispose();
        if (notebook != null) notebook.dispose();
        if (ai != null) ai.dispose();
        if (web != null) {
            web.removeJavascriptInterface("Native");
            web = null;
        }
        super.onDestroy();
    }

    /** 页面主题变化（含跟随系统切换）时由 JS 调回来，同步状态栏/导航栏颜色。 */
    private class Bridge {
        @JavascriptInterface
        public String pdfImage(String filename) {
            if (filename == null || filename.length() > 64 ||
                    !filename.matches("[0-9]{4}-math(?:[1-5]|mba)(?:-answers)?-[0-9]+-[0-9]+\\.png")) return "";
            try (java.io.InputStream in = getAssets().open("bank/" + filename)) {
                java.io.ByteArrayOutputStream data = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int count;
                while ((count = in.read(buffer)) != -1) data.write(buffer, 0, count);
                return android.util.Base64.encodeToString(data.toByteArray(), android.util.Base64.NO_WRAP);
            } catch (java.io.IOException e) {
                return "";
            }
        }

        @JavascriptInterface
        public String versionName() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (android.content.pm.PackageManager.NameNotFoundException e) { return ""; }
        }

        @JavascriptInterface
        public void checkUpdates() {
            runOnUiThread(new Runnable() { @Override public void run() { updates.check(); } });
        }

        @JavascriptInterface
        public String notebookExport(String id, String format, String filename, String data) {
            return notebook.start(id, format, filename, data);
        }

        @JavascriptInterface
        public String study(String method, String arg) { return studyStore.call(method, arg); }

        @JavascriptInterface
        public String aiState() { return ai.state().toString(); }

        @JavascriptInterface
        public void aiConfigure() {
            runOnUiThread(new Runnable() {
                @Override public void run() { ai.configure(darkTheme); }
            });
        }

        @JavascriptInterface
        public String aiStart(String id, String messages, String effort) { return ai.start(id, messages, effort); }

        @JavascriptInterface
        public void aiStop(String id) { ai.stop(id); }

        @JavascriptInterface
        public boolean isSystemDark() {
            int mask = android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            return (getResources().getConfiguration().uiMode & mask) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        }

        @JavascriptInterface
        public void setTheme(final String t) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyBars("dark".equals(t));
                }
            });
        }

        /** 跨设备同步：把同步码放进系统剪贴板 */
        @JavascriptInterface
        public void copy(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        android.content.ClipboardManager cm = (android.content.ClipboardManager)
                                getSystemService(CLIPBOARD_SERVICE);
                        cm.setPrimaryClip(android.content.ClipData.newPlainText("考研数学同步码", text));
                        android.widget.Toast.makeText(MainActivity.this, "同步码已复制",
                                android.widget.Toast.LENGTH_SHORT).show();
                    } catch (Throwable t) {
                        android.widget.Toast.makeText(MainActivity.this, "复制失败，请长按文本框复制",
                                android.widget.Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        /** 跨设备同步：通过微信/QQ/邮件等把同步码发到另一台设备 */
        @JavascriptInterface
        public void share(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
                        i.setType("text/plain");
                        i.putExtra(android.content.Intent.EXTRA_SUBJECT, "考研数学真题 · 同步码");
                        i.putExtra(android.content.Intent.EXTRA_TEXT, text);
                        startActivity(android.content.Intent.createChooser(i, "发送同步码到"));
                    } catch (Throwable t) {
                        android.widget.Toast.makeText(MainActivity.this, "没有可用的发送应用",
                                android.widget.Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }
    }

    private void syncThemeFromPage() {
        if (Build.VERSION.SDK_INT < 19) {
            return;
        }
        web.evaluateJavascript(
                "(function(){var d=document.documentElement.getAttribute('data-theme')||'light';return d;})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        applyBars(value != null && value.indexOf("dark") >= 0);
                    }
                });
    }

    private void applyBars(boolean dark) {
        darkTheme = dark;
        int bg = dark ? DARK_BG : LIGHT_BG;
        web.setBackgroundColor(bg);
        getWindow().getDecorView().setBackgroundColor(bg);
        if (Build.VERSION.SDK_INT >= 21) {
            getWindow().setStatusBarColor(bg);
            getWindow().setNavigationBarColor(bg);
        }
        if (Build.VERSION.SDK_INT >= 23) {
            int flags = getWindow().getDecorView().getSystemUiVisibility();
            if (dark) {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            } else {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            }
            if (Build.VERSION.SDK_INT >= 26) {
                if (dark) {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                } else {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                }
            }
            getWindow().getDecorView().setSystemUiVisibility(flags);
        } else {
            getWindow().setStatusBarColor(0xFF1D4ED8);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    /** 应用内 JS 对话框：去掉 WebView 默认标题里的 “网址为 file:// 的网页显示”。 */
    private final class AppChromeClient extends WebChromeClient {
        private boolean unavailable() {
            return isFinishing() || (Build.VERSION.SDK_INT >= 17 && isDestroyed());
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            if (unavailable()) { result.cancel(); return true; }
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle("提示")
                    .setMessage(message)
                    .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                        @Override public void onClick(DialogInterface dialog, int which) { result.confirm(); }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override public void onCancel(DialogInterface dialog) { result.cancel(); }
                    })
                    .show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            if (unavailable()) { result.cancel(); return true; }
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle("请确认")
                    .setMessage(message)
                    .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                        @Override public void onClick(DialogInterface dialog, int which) { result.confirm(); }
                    })
                    .setNegativeButton("取消", new DialogInterface.OnClickListener() {
                        @Override public void onClick(DialogInterface dialog, int which) { result.cancel(); }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override public void onCancel(DialogInterface dialog) { result.cancel(); }
                    })
                    .show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                  final JsPromptResult result) {
            if (unavailable()) { result.cancel(); return true; }
            final EditText input = new EditText(MainActivity.this);
            input.setSingleLine(true);
            input.setInputType(InputType.TYPE_CLASS_TEXT);
            input.setText(defaultValue == null ? "" : defaultValue);
            input.setSelection(input.getText().length());
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle("输入")
                    .setMessage(message)
                    .setView(input)
                    .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                        @Override public void onClick(DialogInterface dialog, int which) {
                            result.confirm(input.getText().toString());
                        }
                    })
                    .setNegativeButton("取消", new DialogInterface.OnClickListener() {
                        @Override public void onClick(DialogInterface dialog, int which) { result.cancel(); }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override public void onCancel(DialogInterface dialog) { result.cancel(); }
                    })
                    .show();
            input.requestFocus();
            return true;
        }
    }

    /** 返回键/手势返回统一入口：先回上一级，已在首页则退出。 */
    private void goBackInPage() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("(window.__back && window.__back()) || 'exit'",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (value == null || value.indexOf("exit") >= 0) {
                            finish();
                        }
                    }
                });
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null) {
            // 返回键交给网页：先回上一级（题目 → 所在列表 → 分类 → 首页），首页再退出
            goBackInPage();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }
}
