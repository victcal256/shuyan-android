package com.kaoyan.math;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.graphics.drawable.GradientDrawable;
import android.view.View;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputFilter;
import android.text.InputType;
import android.util.Base64;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

/** Native-only credentials and a single cancellable request to the official endpoint. */
final class DeepSeekAssistant {
    static final String FLASH = "deepseek-flash";
    static final String PRO = "deepseek-v4-pro";
    private static final String URL_STRING = "https://api.deepseek.com/chat/completions";
    private static final String ALIAS = "kaoyan.study.deepseek.api.v1";
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9_\\-]{16,256}");
    private static final Pattern ID = Pattern.compile("[a-zA-Z0-9-]{1,48}");
    private static final Pattern IMAGE = Pattern.compile("data:image/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+={0,2}");
    private static final int REQUEST_LIMIT = 1400000;
    private static final int RESPONSE_LIMIT = 48000;
    private static final long DEADLINE_MS = 180000L;

    interface Sink { void accept(JSONObject event); }
    private final Activity activity;
    private final Sink sink;
    private final SharedPreferences prefs;
    private volatile String apiKey = "";
    private volatile String model = FLASH;
    private volatile boolean sessionOnly;
    private volatile boolean disposed;
    private Job job;
    private AlertDialog settings;

    private static final class Job {
        final String id;
        volatile boolean stopped;
        volatile HttpsURLConnection connection;
        Job(String id) { this.id = id; }
    }

    DeepSeekAssistant(Activity activity, Sink sink) {
        this.activity = activity;
        this.sink = sink;
        this.prefs = activity.getSharedPreferences("deepseek-credentials-v1", Context.MODE_PRIVATE);
        model = PRO.equals(prefs.getString("model", "")) ? PRO : FLASH;
        sessionOnly = Build.VERSION.SDK_INT < 23;
        if (!sessionOnly) {
            try {
                String stored = prefs.getString("encrypted", "");
                String iv = prefs.getString("iv", "");
                if (stored != null && !stored.isEmpty() && iv != null && !iv.isEmpty()) {
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE, localKey(false), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
                    String candidate = new String(cipher.doFinal(Base64.decode(stored, Base64.NO_WRAP)), StandardCharsets.UTF_8);
                    if (KEY.matcher(candidate).matches()) apiKey = candidate;
                }
            } catch (Exception lostKey) { /* A key tied to an old device/installation cannot be reused. */ }
        }
    }

    private static SecretKey localKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create || Build.VERSION.SDK_INT < 23) throw new IllegalStateException("Key unavailable");
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }

    private void saveConfig(String key, String selected) {
        model = selected;
        SharedPreferences.Editor edit = prefs.edit().putString("model", selected);
        if (!key.isEmpty()) {
            apiKey = key;
            sessionOnly = true;
            edit.remove("encrypted").remove("iv");
            if (Build.VERSION.SDK_INT >= 23) {
                try {
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.ENCRYPT_MODE, localKey(true));
                    byte[] encrypted = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
                    edit.putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
                    edit.putString("encrypted", Base64.encodeToString(encrypted, Base64.NO_WRAP));
                    sessionOnly = false;
                } catch (Exception noKeystore) { /* Never save a plaintext fallback. */ }
            }
        }
        edit.apply();
        sink.accept(state());
    }

    JSONObject state() {
        JSONObject state = new JSONObject();
        try {
            state.put("kind", "state"); state.put("configured", !apiKey.isEmpty());
            state.put("model", model); state.put("sessionOnly", sessionOnly);
        } catch (JSONException impossible) { }
        return state;
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }

    private GradientDrawable surface(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    void configure(boolean dark) {
        if (disposed || activity.isFinishing() || (settings != null && settings.isShowing())) return;
        final boolean configured = !apiKey.isEmpty();
        Context theme = new android.view.ContextThemeWrapper(activity, dark
                ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert);
        LinearLayout box = new LinearLayout(theme);
        box.setOrientation(LinearLayout.VERTICAL);
        int accent = dark ? 0xffa6bcff : 0xff385bd2;
        int muted = dark ? 0xffb1bed9 : 0xff596781;
        int chip = dark ? 0xff232e45 : 0xfff0f3fa;
        box.setPadding(dp(22), dp(6), dp(22), dp(8));
        TextView hint = new TextView(theme);
        hint.setTextSize(14);
        hint.setTextColor(muted);
        hint.setLineSpacing(dp(3), 1);
        hint.setPadding(0, 0, 0, dp(14));
        hint.setText("在 platform.deepseek.com 创建 API Key。提问使用你的账户额度，密钥不会进入同步码。" +
                (Build.VERSION.SDK_INT < 23 ? "此系统版本仅在本次打开期间保留密钥。" : ""));
        box.addView(hint);
        EditText field = new EditText(theme);
        field.setBackground(surface(chip, 14));
        field.setTextSize(15);
        field.setMinHeight(dp(50));
        field.setPadding(dp(12), dp(8), dp(12), dp(8));
        field.setHintTextColor(muted);
        field.setHint(configured ? "已配置，留空保留现有密钥" : "粘贴 API Key（sk-…）");
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        field.setSingleLine(true);
        field.setFilters(new InputFilter[]{ new InputFilter.LengthFilter(270) });
        field.setSaveEnabled(false);
        if (Build.VERSION.SDK_INT >= 26) field.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        box.addView(field);
        TextView modelLabel = new TextView(theme);
        modelLabel.setText("解题模型");
        modelLabel.setTextSize(14);
        modelLabel.setTextColor(muted);
        modelLabel.setPadding(dp(2), dp(18), 0, dp(4));
        box.addView(modelLabel);
        Spinner spinner = new Spinner(theme);
        spinner.setMinimumHeight(dp(48));
        spinner.setBackgroundTintList(android.content.res.ColorStateList.valueOf(accent));
        String[] models = { "Flash · 支持题目配图", "V4 Pro · 仅文字" };
        ArrayAdapter<String> adapter = new ArrayAdapter<>(theme, android.R.layout.simple_spinner_item, models);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter); spinner.setSelection(PRO.equals(model) ? 1 : 0);
        box.addView(spinner);
        AlertDialog.Builder builder = new AlertDialog.Builder(theme).setTitle("DeepSeek 设置")
                .setView(box).setNegativeButton("取消", null).setPositiveButton("保存", null);
        if (configured) builder.setNeutralButton("清除密钥", null);
        final AlertDialog dialog = builder.create();
        settings = dialog;
        dialog.setOnDismissListener(new DialogInterface.OnDismissListener() {
            @Override public void onDismiss(DialogInterface d) { field.setText(""); settings = null; }
        });
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(accent);
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(muted);
        if (configured) dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setTextColor(dark ? 0xffffb5ab : 0xffad3540);
        if (dialog.getWindow() != null) {
            dialog.getWindow().setBackgroundDrawable(surface(dark ? 0xff1b2336 : 0xffffffff, 24));
            dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
        }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
            String key = field.getText().toString().trim();
            if ((key.isEmpty() && !configured) || (!key.isEmpty() && !KEY.matcher(key).matches())) {
                field.setError("请输入有效的 DeepSeek API Key"); return;
            }
            saveConfig(key, spinner.getSelectedItemPosition() == 1 ? PRO : FLASH);
            dialog.dismiss();
            Toast.makeText(activity, sessionOnly ? "密钥仅保留在本次打开期间" : "已保存 DeepSeek 设置", Toast.LENGTH_SHORT).show();
            }
        });
        if (configured) dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
            apiKey = "";
            prefs.edit().remove("encrypted").remove("iv").apply();
            dialog.dismiss();
            sink.accept(state());
            }
        });
    }

    synchronized String start(String id, String payload, String effort) {
        if (disposed || id == null || !ID.matcher(id).matches() || payload == null || payload.length() > REQUEST_LIMIT) return "invalid";
        if (!("none".equals(effort) || "low".equals(effort) || "high".equals(effort) || "max".equals(effort))) return "invalid";
        String key = apiKey;
        if (key.isEmpty()) return "unconfigured";
        if (job != null) return "busy";
        String selected = model;
        Job current = new Job(id);
        job = current;
        new Thread(new Runnable() {
            @Override public void run() { runRequest(current, payload, key, selected, effort); }
        }, "deepseek-chat").start();
        return "ok";
    }

    synchronized void stop(String id) {
        if (job != null && job.id.equals(id)) interrupt(job);
    }

    private static void interrupt(Job current) {
        current.stopped = true;
        // Some network implementations close sockets synchronously; never do that on the UI thread.
        final HttpsURLConnection c = current.connection;
        if (c != null) new Thread(new Runnable() {
            @Override public void run() { c.disconnect(); }
        }, "deepseek-stop").start();
    }

    synchronized void dispose() {
        disposed = true;
        if (settings != null) settings.dismiss();
        if (job != null) interrupt(job);
        apiKey = "";
    }

    private void emit(String kind, Job current, String text) {
        if (disposed) return;
        try {
            JSONObject e = new JSONObject().put("kind", kind).put("id", current.id);
            if (text != null) e.put("text", text);
            sink.accept(e);
        } catch (JSONException ignored) { }
    }

    private static JSONArray checkedMessages(String payload, boolean vision) throws JSONException {
        JSONArray arr = new JSONArray(payload);
        if (arr.length() < 2 || arr.length() > 21) throw new JSONException("Invalid message count");
        JSONArray checked = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject m = arr.getJSONObject(i);
            String role = m.getString("role");
            if (!(i == 0 ? "system".equals(role) : "assistant".equals(role) || "user".equals(role))) throw new JSONException("Invalid role");
            if (i == arr.length() - 1 && !"user".equals(role)) throw new JSONException("Missing user turn");
            Object content = m.get("content");
            if (content instanceof String) {
                if (((String) content).length() > 48000) throw new JSONException("Message too large");
            } else if (content instanceof JSONArray && vision && i == 1 && "user".equals(role)) {
                JSONArray list = (JSONArray) content, safe = new JSONArray();
                if (list.length() < 2 || list.length() > 4) throw new JSONException("Invalid image count");
                for (int j = 0; j < list.length(); j++) {
                    JSONObject part = list.getJSONObject(j);
                    if (j == 0 && "text".equals(part.optString("type"))) {
                        String text = part.getString("text");
                        if (text.length() > 48000) throw new JSONException("Message too large");
                        safe.put(new JSONObject().put("type", "text").put("text", text));
                    } else if (j != 0 && "image_url".equals(part.optString("type"))) {
                        String url = part.getJSONObject("image_url").getString("url");
                        if (url.length() > 480000 || !IMAGE.matcher(url).matches()) throw new JSONException("Invalid inline image");
                        safe.put(new JSONObject().put("type", "image_url").put("image_url", new JSONObject().put("url", url)));
                    } else throw new JSONException("Invalid content block");
                }
                content = safe;
            } else throw new JSONException("Invalid message content");
            checked.put(new JSONObject().put("role", role).put("content", content));
        }
        return checked;
    }

    private static String errorFor(int status) {
        if (status == 401 || status == 403) return "DeepSeek 未通过鉴权，请检查 API Key。";
        if (status == 402) return "DeepSeek API 余额不足，请检查账户余额。";
        if (status == 429) return "请求太频繁，请稍后再试。";
        if (status == 400 || status == 422) return "DeepSeek 不接受此请求。可以换用较简短的提问，或切换模型后重试。";
        if (status >= 500) return "DeepSeek 服务暂时不可用，请稍后再试。";
        return "DeepSeek 请求失败（HTTP " + status + "）。";
    }

    private void runRequest(Job current, String payload, String key, String selected, String effort) {
        String kind = "error", message = "请求未完成，请重试。";
        HttpsURLConnection connection = null;
        StringBuilder pending = new StringBuilder();
        try {
            boolean flash = FLASH.equals(selected);
            int budget = "max".equals(effort) ? 32768 : "high".equals(effort) ? 16384 : flash ? 8192 : 12288;
            long deadline = "max".equals(effort) ? 300000L : "high".equals(effort) ? 240000L : DEADLINE_MS;
            JSONObject body = new JSONObject().put("model", selected).put("stream", true)
                    .put("thinking", new JSONObject().put("type", "none".equals(effort) ? "disabled" : "enabled"))
                    .put("reasoning_effort", effort)
                    .put("max_tokens", budget)
                    .put("messages", checkedMessages(payload, flash));
            byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
            if (data.length > REQUEST_LIMIT * 2) throw new JSONException("Request too large");
            if (current.stopped) return;
            long start = SystemClock.elapsedRealtime(), lastDispatch = start;
            connection = (HttpsURLConnection) new URL(URL_STRING).openConnection();
            current.connection = connection;
            if (current.stopped) return;
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(65000);
            connection.setUseCaches(false);
            connection.setFixedLengthStreamingMode(data.length);
            connection.setRequestProperty("Authorization", "Bearer " + key);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Accept", "text/event-stream");
            try (OutputStream output = connection.getOutputStream()) { output.write(data); }
            int status = connection.getResponseCode();
            if (status != 200) { message = errorFor(status); return; }
            String reason = "";
            int chars = 0;
            boolean done = false;
            try (BufferedReader input = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while (!current.stopped && (line = input.readLine()) != null) {
                    if (SystemClock.elapsedRealtime() - start > deadline) throw new SocketTimeoutException();
                    if (!line.startsWith("data:")) continue;
                    String event = line.substring(5).trim();
                    if ("[DONE]".equals(event)) { done = true; break; }
                    if (event.isEmpty()) continue;
                    JSONObject packet = new JSONObject(event);
                    if (packet.has("error")) throw new IOException("Stream error");
                    JSONArray choices = packet.optJSONArray("choices");
                    if (choices == null || choices.length() == 0) continue;
                    JSONObject choice = choices.getJSONObject(0);
                    if (!choice.isNull("finish_reason")) reason = choice.optString("finish_reason", "");
                    JSONObject delta = choice.optJSONObject("delta");
                    if (delta != null && !delta.isNull("content")) {
                        String chunk = delta.optString("content", "");
                        int take = Math.min(chunk.length(), RESPONSE_LIMIT - chars);
                        if (take > 0) { chars += take; pending.append(chunk, 0, take); }
                        if (chars >= RESPONSE_LIMIT) { reason = "length"; done = true; break; }
                    }
                    long now = SystemClock.elapsedRealtime();
                    if (pending.length() > 0 && (pending.length() > 250 || now - lastDispatch >= 90)) {
                        emit("delta", current, pending.toString()); pending.setLength(0); lastDispatch = now;
                    }
                }
            }
            if (!current.stopped) {
                if ("length".equals(reason)) { kind = "done"; message = "达到本次输出上限，可以继续追问。"; }
                else if ("content_filter".equals(reason)) message = "DeepSeek 没有返回可展示的完整解答，请换一种问法。";
                else if ((!done && reason.isEmpty()) || "insufficient_system_resource".equals(reason) || "aborted".equals(reason)) message = "回答中途断开，可以重试。";
                else if (chars == 0) message = "DeepSeek 返回了空回答，请重试。";
                else { kind = "done"; message = ""; }
            }
        } catch (SocketTimeoutException slow) {
            message = "连接或回答超时，可以重试。";
        } catch (JSONException bad) {
            message = "题目或回复格式异常，可以换个问法重试。";
        } catch (IOException unavailable) {
            message = "连接 DeepSeek 失败，请检查网络后重试。";
        } catch (RuntimeException unavailable) {
            message = "无法完成请求，请稍后重试。";
        } finally {
            if (connection != null) connection.disconnect();
            synchronized (this) { if (job == current) job = null; }
            if (pending.length() > 0) emit("delta", current, pending.toString());
            if (current.stopped) emit("cancelled", current, "已停止生成");
            else emit(kind, current, message);
        }
    }
}
