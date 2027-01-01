package com.kaoyan.math;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.HashSet;

/**
 * Durable study records. The WebView reads a snapshot at startup and applies
 * changes returned by the native bridge to its in-memory copy.
 */
final class StudyStore {
    private static final String TAG = "StudyStore";
    private static final String DB = "study.db";
    private static final int VERSION = 1;
    private static final Object LOCK = new Object();
    private static long seq = 0;

    private final Helper helper;

    StudyStore(Context context) {
        helper = new Helper(context.getApplicationContext());
    }

    String call(String method, String arg) {
        synchronized (LOCK) {
            try {
                SQLiteDatabase db = helper.getWritableDatabase();
                if ("snapshot".equals(method)) return ok(snapshot(db));
                if ("beginSession".equals(method)) return beginSession(db, json(arg));
                if ("pauseSession".equals(method) || "resumeSession".equals(method) || "endSession".equals(method))
                    return changeSession(db, method, json(arg));
                if ("touchSession".equals(method)) return touchSession(db, json(arg));
                if ("boot".equals(method)) return boot(db, idArg(arg));
                if ("recordAttempt".equals(method)) return recordAttempt(db, json(arg));
                if ("deleteAttempt".equals(method)) return deleteAttempt(db, json(arg));
                if ("attemptsFor".equals(method)) return attemptsFor(db, idArg(arg));
                if ("attemptList".equals(method)) return attemptList(db, json(arg));
                if ("sessionList".equals(method)) return sessionList(db, json(arg));
                if ("stats".equals(method)) return stats(db);
                if ("importLegacy".equals(method)) return importLegacy(db, json(arg));
                if ("importBundle".equals(method)) return mergeRecords(db, json(arg));
                if ("reset".equals(method)) return reset(db);
                return fail("unknown method");
            } catch (Throwable t) {
                Log.w(TAG, "study call failed: " + method, t);
                return fail(t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            }
        }
    }

    private static JSONObject json(String s) throws Exception {
        return s == null || s.isEmpty() ? new JSONObject() : new JSONObject(s);
    }
    private static String idArg(String s) {
        try { return new JSONObject(s == null ? "{}" : s).optString("id", ""); }
        catch (Exception e) { return ""; }
    }
    private static String fail(String msg) {
        try { return new JSONObject().put("ok", false).put("error", msg == null ? "study store error" : msg).toString(); }
        catch (Exception e) { return "{\"ok\":false,\"error\":\"study store error\"}"; }
    }
    private static String ok(Object data) {
        try { return new JSONObject().put("ok", true).put("data", data).toString(); }
        catch (Exception e) { return fail(e.getMessage()); }
    }
    private static long now() { return System.currentTimeMillis(); }
    private static String id(String prefix) {
        seq++;
        return prefix + Long.toString(now(), 36) + "-" + Long.toString(seq, 36);
    }

    private static final class Helper extends SQLiteOpenHelper {
        Helper(Context c) { super(c, DB, null, VERSION); }
        @Override public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)");
            db.execSQL("CREATE TABLE attempts (" +
                    "id TEXT PRIMARY KEY, token TEXT UNIQUE, qid TEXT NOT NULL, session_id TEXT, " +
                    "answer TEXT, is_correct INTEGER NOT NULL, submitted_at INTEGER NOT NULL, " +
                    "started_at INTEGER, duration_ms INTEGER, attempt_number INTEGER, is_first INTEGER, " +
                    "source TEXT, legacy INTEGER NOT NULL DEFAULT 0, meta TEXT, created_at INTEGER NOT NULL)");
            db.execSQL("CREATE TABLE sessions (" +
                    "id TEXT PRIMARY KEY, boot_id TEXT, source TEXT, title TEXT, back TEXT, " +
                    "started_at INTEGER NOT NULL, ended_at INTEGER, duration_ms INTEGER NOT NULL DEFAULT 0, " +
                    "status TEXT NOT NULL, completed_question_count INTEGER NOT NULL DEFAULT 0, " +
                    "total_questions INTEGER NOT NULL DEFAULT 0, active_since INTEGER, " +
                    "last_active_at INTEGER, legacy_results INTEGER NOT NULL DEFAULT 0)");
            db.execSQL("CREATE TABLE active_intervals (" +
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, " +
                    "start_at INTEGER NOT NULL, end_at INTEGER)");
            db.execSQL("CREATE TABLE qstats (" +
                    "qid TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, n_since INTEGER NOT NULL DEFAULT 0, " +
                    "legacy INTEGER NOT NULL DEFAULT 0, first_at INTEGER, first_correct INTEGER)");
            db.execSQL("CREATE TABLE tokens (token TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, at INTEGER NOT NULL)");
            db.execSQL("CREATE TABLE deletions (kind TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(kind,id))");
            db.execSQL("CREATE INDEX idx_attempts_qid ON attempts(qid, submitted_at)");
            db.execSQL("CREATE INDEX idx_attempts_session ON attempts(session_id)");
            db.execSQL("CREATE INDEX idx_intervals_session ON active_intervals(session_id)");
        }
        @Override public void onOpen(SQLiteDatabase db) {
            super.onOpen(db);
            ensureMeta(db);
            // Only derived counts change. Keep the original submissions and grades intact.
            if (!"1".equals(meta(db, "stats_revision"))) {
                db.beginTransaction();
                try {
                    rebuildQuestionStats(db, null);
                    setMeta(db, "stats_revision", "1");
                    db.setTransactionSuccessful();
                } finally { db.endTransaction(); }
            }
        }
        @Override public void onUpgrade(SQLiteDatabase db, int oldV, int newV) {
            // M1 keeps the first schema; later versions use explicit migrations.
        }
    }

    private static void ensureMeta(SQLiteDatabase db) {
        db.execSQL("INSERT OR IGNORE INTO meta(k,v) VALUES('schema','1')");
        db.execSQL("INSERT OR IGNORE INTO meta(k,v) VALUES('migrated','0')");
        db.execSQL("INSERT OR IGNORE INTO meta(k,v) VALUES('boot','')");
    }

    private static String meta(SQLiteDatabase db, String key) {
        Cursor c = db.rawQuery("SELECT v FROM meta WHERE k=?", new String[]{key});
        try { return c.moveToFirst() ? c.getString(0) : null; } finally { c.close(); }
    }
    private static void setMeta(SQLiteDatabase db, String key, String value) {
        ContentValues v = new ContentValues();
        v.put("k", key); v.put("v", value);
        db.insertWithOnConflict("meta", null, v, SQLiteDatabase.CONFLICT_REPLACE);
    }

    private static JSONObject snapshot(SQLiteDatabase db) throws Exception {
        JSONObject out = new JSONObject();
        out.put("v", 1);
        out.put("migration", new JSONObject().put("legacy", "1".equals(meta(db, "migrated"))).put("count", count(db, "attempts")).put("at", JSONObject.NULL));
        JSONArray attempts = new JSONArray();
        Cursor c = db.rawQuery("SELECT * FROM attempts ORDER BY submitted_at, id", null);
        try {
            while (c.moveToNext()) attempts.put(attemptJson(c));
        } finally { c.close(); }
        out.put("attempts", attempts);
        out.put("sessions", readSessions(db, "ORDER BY started_at, id", null));
        out.put("deleted_attempts", deletionJson(db, "attempt"));
        out.put("deleted_sessions", deletionJson(db, "session"));
        JSONObject qstats = new JSONObject();
        // Earlier builds could leave a NULL key after deleting a question's last attempt.
        Cursor q = db.rawQuery("SELECT * FROM qstats WHERE qid IS NOT NULL", null);
        try {
            while (q.moveToNext()) {
                qstats.put(q.getString(q.getColumnIndexOrThrow("qid")), questionStats(q));
            }
        } finally { q.close(); }
        out.put("qstats", qstats);
        out.put("seq", 0);
        return out;
    }

    private static int count(SQLiteDatabase db, String table) {
        Cursor c = db.rawQuery("SELECT COUNT(*) FROM " + table, null);
        try { return c.moveToFirst() ? c.getInt(0) : 0; } finally { c.close(); }
    }
    private static Long longOrNull(Cursor c, String col) {
        int i = c.getColumnIndexOrThrow(col);
        return c.isNull(i) ? null : c.getLong(i);
    }
    private static Integer intOrNull(Cursor c, String col) {
        int i = c.getColumnIndexOrThrow(col);
        return c.isNull(i) ? null : c.getInt(i);
    }
    private static void putNullable(JSONObject o, String key, Object value) throws Exception {
        o.put(key, value == null ? JSONObject.NULL : value);
    }
    private static JSONObject attemptJson(Cursor c) throws Exception {
        JSONObject a = new JSONObject();
        a.put("id", c.getString(c.getColumnIndexOrThrow("id")));
        putNullable(a, "token", c.getString(c.getColumnIndexOrThrow("token")));
        a.put("qid", c.getString(c.getColumnIndexOrThrow("qid")));
        putNullable(a, "session_id", c.getString(c.getColumnIndexOrThrow("session_id")));
        a.put("answer", new JSONObject(c.getString(c.getColumnIndexOrThrow("answer"))));
        a.put("is_correct", c.getInt(c.getColumnIndexOrThrow("is_correct")));
        a.put("submitted_at", c.getLong(c.getColumnIndexOrThrow("submitted_at")));
        putNullable(a, "started_at", longOrNull(c, "started_at"));
        putNullable(a, "duration_ms", longOrNull(c, "duration_ms"));
        putNullable(a, "attempt_number", intOrNull(c, "attempt_number"));
        putNullable(a, "is_first", intOrNull(c, "is_first"));
        a.put("source", c.getString(c.getColumnIndexOrThrow("source")));
        a.put("legacy", c.getInt(c.getColumnIndexOrThrow("legacy")));
        a.put("meta", new JSONObject(c.getString(c.getColumnIndexOrThrow("meta"))));
        return a;
    }
    private static JSONObject sessionFields(Cursor c) throws Exception {
        JSONObject s = new JSONObject();
        s.put("id", c.getString(c.getColumnIndexOrThrow("id")));
        s.put("boot_id", c.getString(c.getColumnIndexOrThrow("boot_id")));
        s.put("source", c.getString(c.getColumnIndexOrThrow("source")));
        s.put("title", c.getString(c.getColumnIndexOrThrow("title")));
        s.put("back", c.getString(c.getColumnIndexOrThrow("back")));
        s.put("started_at", c.getLong(c.getColumnIndexOrThrow("started_at")));
        putNullable(s, "ended_at", longOrNull(c, "ended_at"));
        s.put("duration_ms", c.getLong(c.getColumnIndexOrThrow("duration_ms")));
        s.put("status", c.getString(c.getColumnIndexOrThrow("status")));
        s.put("completed_question_count", c.getInt(c.getColumnIndexOrThrow("completed_question_count")));
        s.put("total_questions", c.getInt(c.getColumnIndexOrThrow("total_questions")));
        putNullable(s, "active_since", longOrNull(c, "active_since"));
        putNullable(s, "last_active_at", longOrNull(c, "last_active_at"));
        s.put("legacy_results", c.getInt(c.getColumnIndexOrThrow("legacy_results")));
        return s;
    }

    // Page sessions before fetching intervals. A session can span several days
    // and have any number of pauses, including an open interval with a null end.
    private static JSONArray readSessions(SQLiteDatabase db, String clause, String[] args) throws Exception {
        JSONArray result = new JSONArray();
        HashMap<String, JSONArray> bySession = new HashMap<>();
        try (Cursor rows = db.rawQuery("SELECT * FROM sessions " + clause, args)) {
            while (rows.moveToNext()) {
                JSONObject session = sessionFields(rows);
                JSONArray intervals = new JSONArray();
                bySession.put(session.getString("id"), intervals);
                result.put(session.put("intervals", intervals));
            }
        }
        if (bySession.isEmpty()) return result;
        String filter = args == null ? "" : " WHERE session_id IN (SELECT id FROM sessions " + clause + ")";
        try (Cursor rows = db.rawQuery("SELECT session_id,start_at,end_at FROM active_intervals" +
                filter + " ORDER BY start_at,id", args)) {
            while (rows.moveToNext()) {
                JSONArray intervals = bySession.get(rows.getString(0));
                if (intervals == null) continue;
                JSONObject iv = new JSONObject().put("start", rows.getLong(1));
                putNullable(iv, "end", longOrNull(rows, "end_at"));
                intervals.put(iv);
            }
        }
        return result;
    }

    private static void openInterval(SQLiteDatabase db, String id, long at) {
        ContentValues iv = new ContentValues();
        iv.put("session_id", id); iv.put("start_at", at);
        db.insertOrThrow("active_intervals", null, iv);
    }

    private static String beginSession(SQLiteDatabase db, JSONObject o) throws Exception {
        String id = id("s");
        ContentValues v = new ContentValues();
        v.put("id", id);
        v.put("boot_id", o.optString("boot_id", ""));
        v.put("source", o.optString("source", "custom"));
        v.put("title", o.optString("title", ""));
        v.put("back", o.optString("back", ""));
        long at = o.optLong("started_at", now());
        v.put("started_at", at);
        v.put("duration_ms", 0);
        v.put("status", "active");
        v.put("completed_question_count", o.optInt("completed", 0));
        v.put("total_questions", o.optInt("total", 0));
        v.put("active_since", at);
        v.put("last_active_at", at);
        v.put("legacy_results", o.optInt("legacyResults", 0));
        db.beginTransaction();
        try {
            db.insertOrThrow("sessions", null, v);
            openInterval(db, id, at);
            String result = ok(sessionRow(db, id));
            db.setTransactionSuccessful();
            return result;
        } finally { db.endTransaction(); }
    }

    private static JSONObject sessionRow(SQLiteDatabase db, String id) throws Exception {
        return readSessions(db, "WHERE id=?", new String[]{id}).optJSONObject(0);
    }
    private static JSONObject sessionState(SQLiteDatabase db, String id) throws Exception {
        try (Cursor c = db.rawQuery("SELECT * FROM sessions WHERE id=?", new String[]{id})) {
            return c.moveToFirst() ? sessionFields(c) : null;
        }
    }
    private static void closeInterval(SQLiteDatabase db, String sessionId, long at) {
        ContentValues v = new ContentValues();
        v.put("end_at", at);
        db.update("active_intervals", v, "session_id=? AND end_at IS NULL", new String[]{sessionId});
    }
    /** The session row and its foreground interval must commit together. */
    private static String changeSession(SQLiteDatabase db, String method, JSONObject o) throws Exception {
        String id = o.optString("id", "");
        boolean resume = "resumeSession".equals(method), finish = "endSession".equals(method);
        db.beginTransaction();
        try {
            JSONObject s = sessionState(db, id);
            if (s == null) return fail("session missing");
            boolean active = "active".equals(s.optString("status"));
            boolean paused = "paused".equals(s.optString("status"));
            if (finish && !active && !paused) return fail("session ended");
            if (!finish && (resume ? !paused : !active)) return fail("invalid session transition");
            long at = now();
            ContentValues v = new ContentValues();
            v.put("last_active_at", at);
            if (resume) {
                v.put("status", "active");
                v.put("active_since", at);
                openInterval(db, id, at);
            } else {
                if (active) {
                    long elapsed = Math.max(0, at - s.optLong("active_since", at));
                    v.put("duration_ms", s.optLong("duration_ms", 0) + elapsed);
                }
                v.putNull("active_since");
                v.put("status", finish ? o.optString("status", "completed") : "paused");
                if (finish) v.put("ended_at", at);
                closeInterval(db, id, at);
            }
            db.update("sessions", v, "id=?", new String[]{id});
            String result = ok(sessionRow(db, id));
            db.setTransactionSuccessful();
            return result;
        } finally { db.endTransaction(); }
    }

    private static String touchSession(SQLiteDatabase db, JSONObject o) throws Exception {
        String id = o.optString("id", "");
        JSONObject s = sessionState(db, id);
        if (s == null) return fail("session missing");
        ContentValues v = new ContentValues();
        v.put("last_active_at", now());
        if (o.has("completed")) v.put("completed_question_count", o.optInt("completed", s.optInt("completed_question_count", 0)));
        db.update("sessions", v, "id=?", new String[]{id});
        return ok(sessionRow(db, id));
    }
    private static String boot(SQLiteDatabase db, String bootId) throws Exception {
        long at = now();
        db.beginTransaction();
        try {
            db.execSQL("UPDATE active_intervals SET end_at=MAX(start_at,(SELECT MIN(?,COALESCE(last_active_at,started_at)) " +
                    "FROM sessions WHERE sessions.id=active_intervals.session_id)) WHERE end_at IS NULL AND session_id IN " +
                    "(SELECT id FROM sessions WHERE status IN ('active','paused') AND COALESCE(boot_id,'')<>?)",
                    new Object[]{at, bootId});
            db.execSQL("UPDATE sessions SET duration_ms=duration_ms+CASE WHEN status='active' AND active_since>0 " +
                    "THEN MAX(0,MIN(?,COALESCE(last_active_at,started_at))-active_since) ELSE 0 END, " +
                    "status='interrupted',ended_at=MIN(?,COALESCE(last_active_at,started_at)),active_since=NULL " +
                    "WHERE status IN ('active','paused') AND COALESCE(boot_id,'')<>?", new Object[]{at, at, bootId});
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        return ok(true);
    }

    private static JSONArray deletionJson(SQLiteDatabase db, String kind) throws Exception {
        JSONArray arr = new JSONArray();
        Cursor c = db.rawQuery("SELECT id,at FROM deletions WHERE kind=? ORDER BY at", new String[]{kind});
        try {
            while (c.moveToNext()) arr.put(new JSONObject().put("id", c.getString(0)).put("at", c.getLong(1)));
        } finally { c.close(); }
        return arr;
    }

    private static JSONObject questionStats(Cursor c) throws Exception {
        JSONObject stats = new JSONObject().put("n", c.getInt(c.getColumnIndexOrThrow("n")))
                .put("nSince", c.getInt(c.getColumnIndexOrThrow("n_since")))
                .put("legacy", c.getInt(c.getColumnIndexOrThrow("legacy")));
        putNullable(stats, "first_at", longOrNull(c, "first_at"));
        putNullable(stats, "first_correct", intOrNull(c, "first_correct"));
        return stats;
    }

    private static JSONObject qstatsJson(SQLiteDatabase db, String qid) throws Exception {
        try (Cursor c = db.rawQuery("SELECT * FROM qstats WHERE qid=?", new String[]{qid})) {
            return c.moveToFirst() ? questionStats(c) : new JSONObject();
        }
    }

    private static String recordAttempt(SQLiteDatabase db, JSONObject o) throws Exception {
        String token = o.optString("token", "");
        String qid = o.optString("qid", "");
        if (token.isEmpty() || qid.isEmpty()) return fail("token and qid required");
        // attempts.token already has a unique index, including records imported by older versions.
        try (Cursor c = db.rawQuery("SELECT * FROM attempts WHERE token=?", new String[]{token})) {
            if (c.moveToFirst()) {
                JSONObject existing = attemptJson(c);
                return new JSONObject().put("ok", true).put("duplicate", true).put("data", existing)
                        .put("qstats", qstatsJson(db, existing.getString("qid"))).toString();
            }
        }
        String aid = id("a");
        db.beginTransaction();
        try {
            JSONObject prior = qstatsJson(db, qid);
            int n = prior.optInt("n", 0);
            boolean legacy = o.optBoolean("legacy", false);
            boolean unknownOrder = legacy || prior.optInt("legacy", 0) != 0;
            long submitted = o.optLong("submitted_at", now());
            ContentValues v = new ContentValues();
            v.put("id", aid); v.put("token", token); v.put("qid", qid);
            if (!o.isNull("session_id")) v.put("session_id", o.getString("session_id"));
            v.put("answer", o.optJSONObject("answer") == null ? "{}" : o.optJSONObject("answer").toString());
            v.put("is_correct", o.optInt("is_correct", 0));
            v.put("submitted_at", submitted);
            if (o.has("started_at") && !o.isNull("started_at")) v.put("started_at", o.optLong("started_at")); else v.putNull("started_at");
            if (o.has("duration_ms") && !o.isNull("duration_ms")) v.put("duration_ms", o.optLong("duration_ms")); else v.putNull("duration_ms");
            if (!unknownOrder) {
                v.put("attempt_number", n + 1);
                v.put("is_first", n == 0 ? 1 : 0);
            }
            v.put("source", o.optString("source", "custom"));
            v.put("legacy", legacy ? 1 : 0);
            v.put("meta", o.optJSONObject("meta") == null ? "{}" : o.optJSONObject("meta").toString());
            v.put("created_at", now());
            db.insertOrThrow("attempts", null, v);

            ContentValues q = new ContentValues();
            q.put("n", n + 1);
            q.put("n_since", prior.optInt("nSince", 0) + (legacy ? 0 : 1));
            q.put("legacy", unknownOrder ? 1 : 0);
            if (!legacy && (prior.isNull("first_at") || submitted < prior.optLong("first_at"))) {
                q.put("first_at", submitted);
                q.put("first_correct", o.optInt("is_correct", 0));
            }
            if (prior.length() == 0) {
                q.put("qid", qid);
                db.insertOrThrow("qstats", null, q);
            } else db.update("qstats", q, "qid=?", new String[]{qid});
            // Keep the old token table usable if the app is rolled back.
            ContentValues t = new ContentValues();
            t.put("token", token); t.put("attempt_id", aid); t.put("at", now());
            db.insertWithOnConflict("tokens", null, t, SQLiteDatabase.CONFLICT_REPLACE);
            if (o.has("session_id") && !o.isNull("session_id")) {
                ContentValues heartbeat = new ContentValues();
                heartbeat.put("last_active_at", now());
                if (!o.isNull("completed")) heartbeat.put("completed_question_count", o.getInt("completed"));
                db.update("sessions", heartbeat, "id=? AND status='active'", new String[]{o.optString("session_id")});
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }

        Cursor ac = db.rawQuery("SELECT * FROM attempts WHERE id=?", new String[]{aid});
        try {
            JSONObject a = ac.moveToFirst() ? attemptJson(ac) : new JSONObject();
            return new JSONObject().put("ok", true).put("data", a)
                    .put("qstats", qstatsJson(db, qid)).toString();
        } finally { ac.close(); }
    }

    private static String deleteAttempt(SQLiteDatabase db, JSONObject o) throws Exception {
        String id = o.optString("id", "");
        if (id.isEmpty()) return fail("missing id");
        db.beginTransaction();
        try {
            String qid = "";
            Cursor c = db.rawQuery("SELECT qid FROM attempts WHERE id=?", new String[]{id});
            try { if (c.moveToFirst()) qid = c.getString(0); } finally { c.close(); }
            if (qid.isEmpty()) return fail("attempt not found");
            db.delete("attempts", "id=?", new String[]{id});
            db.delete("tokens", "attempt_id=?", new String[]{id});
            markDeletion(db, "attempt", id, now());
            rebuildQuestionStats(db, qid);
            db.setTransactionSuccessful();
            return "{\"ok\":true}";
        } finally { db.endTransaction(); }
    }

    private static String attemptsFor(SQLiteDatabase db, String qid) throws Exception {
        JSONArray arr = new JSONArray();
        Cursor c = db.rawQuery("SELECT * FROM attempts WHERE qid=? ORDER BY submitted_at, id", new String[]{qid});
        try { while (c.moveToNext()) arr.put(attemptJson(c)); } finally { c.close(); }
        return ok(arr);
    }
    private static String attemptList(SQLiteDatabase db, JSONObject o) throws Exception {
        int limit = Math.max(1, Math.min(5000, o.optInt("limit", 5000)));
        int offset = Math.max(0, o.optInt("offset", 0));
        JSONArray arr = new JSONArray();
        Cursor c = db.rawQuery("SELECT * FROM attempts ORDER BY submitted_at DESC, id DESC LIMIT ? OFFSET ?", new String[]{String.valueOf(limit), String.valueOf(offset)});
        try { while (c.moveToNext()) arr.put(attemptJson(c)); } finally { c.close(); }
        return ok(arr);
    }
    private static String sessionList(SQLiteDatabase db, JSONObject o) throws Exception {
        int limit = Math.max(1, Math.min(5000, o.optInt("limit", 5000)));
        int offset = Math.max(0, o.optInt("offset", 0));
        return ok(readSessions(db, "ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?",
                new String[]{String.valueOf(limit), String.valueOf(offset)}));
    }
    private static String stats(SQLiteDatabase db) throws Exception {
        Cursor c = db.rawQuery("SELECT COUNT(*), SUM(CASE WHEN is_correct=1 THEN 1 ELSE 0 END), COUNT(DISTINCT qid) FROM attempts WHERE legacy=0", null);
        try {
            c.moveToFirst();
            return ok(new JSONObject().put("total", c.getInt(0)).put("correct", c.getInt(1))
                    .put("questions", c.getInt(2)).put("legacy", count(db, "attempts") - c.getInt(0)));
        } finally { c.close(); }
    }

    private static String importLegacy(SQLiteDatabase db, JSONObject o) throws Exception {
        if ("1".equals(meta(db, "migrated"))) return ok(new JSONObject().put("skipped", true));
        return mergeRecords(db, o);
    }

    private static int insertRecords(SQLiteDatabase db, JSONObject store) throws Exception {
        JSONArray attempts = store.optJSONArray("attempts");
        JSONArray sessions = store.optJSONArray("sessions");
        HashSet<String> deletedAttempts = deletedIds(db, "attempt");
        HashSet<String> deletedSessions = deletedIds(db, "session");
        int added = 0;
        for (int i = 0; attempts != null && i < attempts.length(); i++) {
            JSONObject a = attempts.getJSONObject(i);
            if (deletedAttempts.contains(a.getString("id"))) continue;
            ContentValues v = new ContentValues();
            v.put("id", a.getString("id")); v.put("qid", a.getString("qid"));
            // SQL NULL permits multiple legacy attempts without a token.
            if (!a.isNull("token") && !a.optString("token").isEmpty()) v.put("token", a.getString("token"));
            if (!a.isNull("session_id")) v.put("session_id", a.getString("session_id"));
            v.put("answer", a.optJSONObject("answer") == null ? "{}" : a.optJSONObject("answer").toString());
            v.put("is_correct", a.optBoolean("is_correct", false) ? 1 : a.optInt("is_correct", 0));
            v.put("submitted_at", a.optLong("submitted_at", 0));
            if (a.has("started_at") && !a.isNull("started_at")) v.put("started_at", a.optLong("started_at")); else v.putNull("started_at");
            if (a.has("duration_ms") && !a.isNull("duration_ms")) v.put("duration_ms", a.optLong("duration_ms")); else v.putNull("duration_ms");
            if (a.has("attempt_number") && !a.isNull("attempt_number")) v.put("attempt_number", a.optInt("attempt_number")); else v.putNull("attempt_number");
            if (a.isNull("is_first")) v.putNull("is_first");
            else v.put("is_first", a.optBoolean("is_first", false) ? 1 : a.optInt("is_first", 0));
            v.put("source", a.optString("source", "legacy"));
            v.put("legacy", a.optBoolean("legacy", false) ? 1 : a.optInt("legacy", 0));
            v.put("meta", a.optJSONObject("meta") == null ? "{}" : a.optJSONObject("meta").toString());
            v.put("created_at", a.optLong("created_at", now()));
            if (db.insertWithOnConflict("attempts", null, v, SQLiteDatabase.CONFLICT_IGNORE) != -1) added++;
        }
        for (int i = 0; sessions != null && i < sessions.length(); i++) {
            JSONObject s = sessions.getJSONObject(i);
            if (deletedSessions.contains(s.getString("id"))) continue;
            ContentValues v = new ContentValues();
            v.put("id", s.optString("id")); v.put("boot_id", s.optString("boot_id", ""));
            v.put("source", s.optString("source", "custom")); v.put("title", s.optString("title", ""));
            v.put("back", s.optString("back", "")); v.put("started_at", s.optLong("started_at", now()));
            v.put("ended_at", s.optLong("ended_at", 0)); v.put("duration_ms", s.optLong("duration_ms", 0));
            v.put("status", s.optString("status", "interrupted")); v.put("completed_question_count", s.optInt("completed_question_count", 0));
            v.put("total_questions", s.optInt("total_questions", 0)); v.put("active_since", s.optLong("active_since", 0));
            v.put("last_active_at", s.optLong("last_active_at", 0)); v.put("legacy_results", s.optInt("legacy_results", 0));
            if (db.insertWithOnConflict("sessions", null, v, SQLiteDatabase.CONFLICT_IGNORE) != -1) {
                JSONArray spans = s.optJSONArray("intervals");
                for (int j = 0; spans != null && j < spans.length(); j++) {
                    JSONObject span = spans.optJSONObject(j);
                    if (span == null) continue;
                    long start = span.optLong("start", 0), end = span.optLong("end", 0);
                    if (start <= 0 || (end <= start && !span.isNull("end"))) continue;
                    ContentValues iv = new ContentValues();
                    iv.put("session_id", s.optString("id")); iv.put("start_at", start);
                    if (end > start) iv.put("end_at", end);
                    db.insertOrThrow("active_intervals", null, iv);
                }
            }
        }
        return added;
    }

    private static HashSet<String> deletedIds(SQLiteDatabase db, String kind) {
        HashSet<String> ids = new HashSet<>();
        try (Cursor rows = db.rawQuery("SELECT id FROM deletions WHERE kind=?", new String[]{kind})) {
            while (rows.moveToNext()) ids.add(rows.getString(0));
        }
        return ids;
    }

    private static void markDeletion(SQLiteDatabase db, String kind, String id, long at) {
        ContentValues v = new ContentValues();
        v.put("kind", kind); v.put("id", id); v.put("at", at);
        db.insertWithOnConflict("deletions", null, v, SQLiteDatabase.CONFLICT_IGNORE);
    }

    private static void importDeletions(SQLiteDatabase db, String kind, JSONArray entries) {
        for (int i = 0; entries != null && i < entries.length(); i++) {
            Object entry = entries.opt(i);
            JSONObject row = entries.optJSONObject(i);
            String id = row != null ? row.optString("id", "") : entry instanceof String ? (String) entry : "";
            if (!id.isEmpty()) markDeletion(db, kind, id, row == null ? now() : row.optLong("at", now()));
        }
    }

    private static void rebuildQuestionStats(SQLiteDatabase db, String qid) {
        String[] args = qid == null ? new String[0] : new String[]{qid};
        db.delete("qstats", qid == null ? null : "qid=?", args);
        // No aggregate row when the final attempt for a question is removed.
        db.execSQL("INSERT INTO qstats(qid,n,n_since,legacy,first_at,first_correct) " +
                "SELECT qid,COUNT(*),SUM(CASE WHEN legacy=0 THEN 1 ELSE 0 END),MAX(legacy)," +
                "MIN(CASE WHEN legacy=0 AND submitted_at>0 THEN submitted_at END)," +
                "(SELECT is_correct FROM attempts a2 WHERE a2.qid=a.qid AND a2.legacy=0 AND a2.submitted_at>0 ORDER BY submitted_at,id LIMIT 1) " +
                "FROM attempts a " + (qid == null ? "" : "WHERE qid=? ") + "GROUP BY qid", args);
    }

    /** Merge atomically. Deleted IDs take precedence over older copies of the same record. */
    private static String mergeRecords(SQLiteDatabase db, JSONObject o) throws Exception {
        JSONObject store = o.optJSONObject("store");
        if (store == null) return fail("store required");
        db.beginTransaction();
        try {
            // Browser snapshots use camelCase, exported bundles use snake_case.
            importDeletions(db, "attempt", store.optJSONArray("deletedAttempts"));
            importDeletions(db, "session", store.optJSONArray("deletedSessions"));
            importDeletions(db, "attempt", store.optJSONArray("deleted_attempts"));
            importDeletions(db, "session", store.optJSONArray("deleted_sessions"));
            db.execSQL("DELETE FROM attempts WHERE id IN (SELECT id FROM deletions WHERE kind='attempt')");
            db.execSQL("DELETE FROM tokens WHERE attempt_id IN (SELECT id FROM deletions WHERE kind='attempt')");
            db.execSQL("DELETE FROM sessions WHERE id IN (SELECT id FROM deletions WHERE kind='session')");
            db.execSQL("DELETE FROM active_intervals WHERE session_id IN (SELECT id FROM deletions WHERE kind='session')");
            int added = insertRecords(db, store);
            rebuildQuestionStats(db, null);
            db.execSQL("INSERT OR IGNORE INTO tokens(token,attempt_id,at) SELECT token,id,created_at FROM attempts WHERE token IS NOT NULL AND token<>''");
            setMeta(db, "migrated", "1");
            String result = ok(new JSONObject().put("skipped", false).put("attempts", added).put("sessions", count(db, "sessions")));
            db.setTransactionSuccessful();
            return result;
        } finally { db.endTransaction(); }
    }

    private static String reset(SQLiteDatabase db) {
        db.beginTransaction();
        try {
            db.delete("attempts", null, null); db.delete("sessions", null, null);
            db.delete("active_intervals", null, null); db.delete("qstats", null, null);
            db.delete("tokens", null, null); setMeta(db, "migrated", "0");
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        return ok(new JSONObject());
    }
}
