package com.kaoyan.math;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native SQLite study store. M1 foundation: one database, explicit transactions,
 * stable IDs and idempotent attempt tokens. The JS side still keeps a cache while
 * the repository adapter is being switched over; this class is the durable source
 * once that switch lands.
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
                ensureMeta(db);
                if ("snapshot".equals(method)) return ok(snapshot(db));
                if ("beginSession".equals(method)) return beginSession(db, json(arg));
                if ("pauseSession".equals(method)) return pauseSession(db, idArg(arg));
                if ("resumeSession".equals(method)) return resumeSession(db, idArg(arg));
                if ("endSession".equals(method)) return endSession(db, json(arg));
                if ("touchSession".equals(method)) return touchSession(db, json(arg));
                if ("boot".equals(method)) return boot(db, idArg(arg));
                if ("recordAttempt".equals(method)) return recordAttempt(db, json(arg));
                if ("deleteAttempt".equals(method)) return deleteAttempt(db, json(arg));
                if ("attemptsFor".equals(method)) return attemptsFor(db, idArg(arg));
                if ("attemptList".equals(method)) return attemptList(db, json(arg));
                if ("sessionList".equals(method)) return sessionList(db, json(arg));
                if ("stats".equals(method)) return stats(db);
                if ("importLegacy".equals(method)) return importLegacy(db, json(arg));
                if ("importBundle".equals(method)) return importBundle(db, json(arg));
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
            db.execSQL("INSERT INTO meta(k,v) VALUES('schema','1')");
            db.execSQL("INSERT INTO meta(k,v) VALUES('migrated','0')");
            db.execSQL("INSERT INTO meta(k,v) VALUES('boot','')");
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
        JSONArray sessions = new JSONArray();
        Cursor s = db.rawQuery("SELECT * FROM sessions ORDER BY started_at, id", null);
        try {
            while (s.moveToNext()) sessions.put(sessionJson(db, s));
        } finally { s.close(); }
        out.put("sessions", sessions);
        out.put("deleted_attempts", deletionJson(db, "attempt"));
        out.put("deleted_sessions", deletionJson(db, "session"));
        JSONObject qstats = new JSONObject();
        Cursor q = db.rawQuery("SELECT * FROM qstats", null);
        try {
            while (q.moveToNext()) {
                qstats.put(q.getString(q.getColumnIndexOrThrow("qid")), new JSONObject()
                        .put("n", q.getInt(q.getColumnIndexOrThrow("n")))
                        .put("nSince", q.getInt(q.getColumnIndexOrThrow("n_since")))
                        .put("legacy", q.getInt(q.getColumnIndexOrThrow("legacy")))
                        .put("first_at", longOrNull(q, "first_at"))
                        .put("first_correct", intOrNull(q, "first_correct")));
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
    private static JSONObject sessionJson(SQLiteDatabase db, Cursor c) throws Exception {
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
        JSONArray intervals = new JSONArray();
        Cursor rows = db.rawQuery("SELECT start_at,end_at FROM active_intervals WHERE session_id=? ORDER BY start_at,id",
                new String[]{s.getString("id")});
        try {
            while (rows.moveToNext()) {
                JSONObject iv = new JSONObject().put("start", rows.getLong(0));
                putNullable(iv, "end", longOrNull(rows, "end_at"));
                intervals.put(iv);
            }
        } finally { rows.close(); }
        s.put("intervals", intervals);
        return s;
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
        Cursor c = db.rawQuery("SELECT * FROM sessions WHERE id=?", new String[]{id});
        try { return c.moveToFirst() ? sessionJson(db, c) : null; } finally { c.close(); }
    }
    private static void closeInterval(SQLiteDatabase db, String sessionId, long at) {
        ContentValues v = new ContentValues();
        v.put("end_at", at);
        db.update("active_intervals", v, "session_id=? AND end_at IS NULL", new String[]{sessionId});
    }
    private static String pauseSession(SQLiteDatabase db, String id) throws Exception {
        JSONObject s = sessionRow(db, id);
        if (s == null || !"active".equals(s.optString("status"))) return fail("session not active");
        long at = now();
        long active = s.optLong("active_since", at);
        long add = Math.max(0, at - active);
        ContentValues v = new ContentValues();
        v.put("duration_ms", s.optLong("duration_ms", 0) + add);
        v.put("active_since", (Long) null);
        v.put("status", "paused");
        v.put("last_active_at", at);
        db.update("sessions", v, "id=?", new String[]{id});
        closeInterval(db, id, at);
        return ok(sessionRow(db, id));
    }
    private static String resumeSession(SQLiteDatabase db, String id) throws Exception {
        JSONObject s = sessionRow(db, id);
        if (s == null || !"paused".equals(s.optString("status"))) return fail("session not paused");
        ContentValues v = new ContentValues();
        long at = now();
        v.put("status", "active");
        v.put("active_since", at);
        v.put("last_active_at", at);
        db.update("sessions", v, "id=?", new String[]{id});
        openInterval(db, id, at);
        return ok(sessionRow(db, id));
    }
    private static String endSession(SQLiteDatabase db, JSONObject o) throws Exception {
        String id = o.optString("id", "");
        String status = o.optString("status", "completed");
        JSONObject s = sessionRow(db, id);
        if (s == null) return fail("session missing");
        long duration = s.optLong("duration_ms", 0);
        long at = now();
        if ("active".equals(s.optString("status"))) duration += Math.max(0, at - s.optLong("active_since", at));
        ContentValues v = new ContentValues();
        v.put("duration_ms", duration);
        v.put("status", status);
        v.put("ended_at", at);
        v.put("active_since", (Long) null);
        v.put("last_active_at", at);
        db.update("sessions", v, "id=?", new String[]{id});
        closeInterval(db, id, at);
        return ok(sessionRow(db, id));
    }

    private static String touchSession(SQLiteDatabase db, JSONObject o) throws Exception {
        String id = o.optString("id", "");
        JSONObject s = sessionRow(db, id);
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

    private static JSONObject qstatsJson(SQLiteDatabase db, String qid) throws Exception {
        Cursor c = db.rawQuery("SELECT * FROM qstats WHERE qid=?", new String[]{qid});
        try {
            if (!c.moveToFirst()) return new JSONObject();
            return new JSONObject().put("n", c.getInt(c.getColumnIndexOrThrow("n")))
                    .put("nSince", c.getInt(c.getColumnIndexOrThrow("n_since")))
                    .put("legacy", c.getInt(c.getColumnIndexOrThrow("legacy")))
                    .put("first_at", longOrNull(c, "first_at") == null ? JSONObject.NULL : longOrNull(c, "first_at"))
                    .put("first_correct", intOrNull(c, "first_correct") == null ? JSONObject.NULL : intOrNull(c, "first_correct"));
        } finally { c.close(); }
    }

    private static int ensureQstats(SQLiteDatabase db, String qid, boolean legacy) {
        Cursor c = db.rawQuery("SELECT n FROM qstats WHERE qid=?", new String[]{qid});
        try {
            if (c.moveToFirst()) return c.getInt(0);
        } finally { c.close(); }
        ContentValues v = new ContentValues();
        v.put("qid", qid); v.put("n", 0); v.put("n_since", 0); v.put("legacy", legacy ? 1 : 0);
        db.insert("qstats", null, v);
        return 0;
    }

    private static String recordAttempt(SQLiteDatabase db, JSONObject o) throws Exception {
        String token = o.optString("token", "");
        if (token.isEmpty()) return fail("token required");
        Cursor tc = db.rawQuery("SELECT attempt_id FROM tokens WHERE token=?", new String[]{token});
        try {
            if (tc.moveToFirst()) {
                String aid = tc.getString(0);
                Cursor ac = db.rawQuery("SELECT * FROM attempts WHERE id=?", new String[]{aid});
                try {
                    JSONObject a = ac.moveToFirst() ? attemptJson(ac) : new JSONObject();
                    return new JSONObject().put("ok", true).put("duplicate", true).put("data", a)
                            .put("qstats", qstatsJson(db, a.optString("qid", ""))).toString();
                } finally { ac.close(); }
            }
        } finally { tc.close(); }

        String qid = o.optString("qid", "");
        if (qid.isEmpty()) return fail("qid required");
        boolean legacy = o.optBoolean("legacy", false);
        int n = ensureQstats(db, qid, legacy);
        int number = legacy ? 0 : n + 1;
        Integer isFirst = legacy ? null : (n == 0 ? 1 : 0);
        String aid = id("a");
        db.beginTransaction();
        try {
            ContentValues v = new ContentValues();
            v.put("id", aid); v.put("token", token); v.put("qid", qid);
            v.put("session_id", o.optString("session_id", null));
            v.put("answer", o.optJSONObject("answer") == null ? "{}" : o.optJSONObject("answer").toString());
            v.put("is_correct", o.optInt("is_correct", 0));
            v.put("submitted_at", o.optLong("submitted_at", now()));
            if (o.has("started_at") && !o.isNull("started_at")) v.put("started_at", o.optLong("started_at")); else v.putNull("started_at");
            if (o.has("duration_ms") && !o.isNull("duration_ms")) v.put("duration_ms", o.optLong("duration_ms")); else v.putNull("duration_ms");
            if (legacy) v.putNull("attempt_number"); else v.put("attempt_number", number);
            if (isFirst == null) v.putNull("is_first"); else v.put("is_first", isFirst);
            v.put("source", o.optString("source", "custom"));
            v.put("legacy", legacy ? 1 : 0);
            v.put("meta", o.optJSONObject("meta") == null ? "{}" : o.optJSONObject("meta").toString());
            v.put("created_at", now());
            db.insertOrThrow("attempts", null, v);

            ContentValues q = new ContentValues();
            q.put("n", legacy ? n : n + 1);
            q.put("n_since", n + 1);
            if (n == 0 && isFirst != null) {
                q.put("first_at", o.optLong("submitted_at", now()));
                q.put("first_correct", o.optInt("is_correct", 0));
            }
            db.update("qstats", q, "qid=?", new String[]{qid});
            ContentValues t = new ContentValues();
            t.put("token", token); t.put("attempt_id", aid); t.put("at", now());
            db.insertOrThrow("tokens", null, t);
            if (o.has("session_id") && !o.isNull("session_id")) {
                ContentValues heartbeat = new ContentValues();
                heartbeat.put("last_active_at", now());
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
        if (id.length() == 0) return "{\"ok\":false,\"error\":\"missing id\"}";
        db.beginTransaction();
        try {
            String qid = "";
            Cursor c = db.rawQuery("SELECT qid FROM attempts WHERE id=?", new String[]{id});
            try { if (c.moveToFirst()) qid = c.getString(0); } finally { c.close(); }
            if (qid.length() == 0) return "{\"ok\":false,\"error\":\"attempt not found\"}";
            db.delete("attempts", "id=?", new String[]{id});
            ContentValues d = new ContentValues();
            d.put("kind", "attempt"); d.put("id", id); d.put("at", now());
            db.insertWithOnConflict("deletions", null, d, SQLiteDatabase.CONFLICT_REPLACE);
            db.delete("qstats", "qid=?", new String[]{qid});
            db.execSQL("INSERT INTO qstats(qid,n,n_since,legacy,first_at,first_correct) " +
                    "SELECT qid,COUNT(*),SUM(CASE WHEN legacy=0 THEN 1 ELSE 0 END)," +
                    "CASE WHEN SUM(CASE WHEN legacy=0 THEN 1 ELSE 0 END)=0 THEN 1 ELSE 0 END," +
                    "MIN(CASE WHEN legacy=0 THEN submitted_at END)," +
                    "(SELECT is_correct FROM attempts a2 WHERE a2.qid=attempts.qid AND a2.legacy=0 ORDER BY submitted_at,id LIMIT 1) " +
                    "FROM attempts WHERE qid=?", new String[]{qid});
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
        JSONArray arr = new JSONArray();
        Cursor c = db.rawQuery("SELECT * FROM sessions ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?", new String[]{String.valueOf(limit), String.valueOf(offset)});
        try { while (c.moveToNext()) arr.put(sessionJson(db, c)); } finally { c.close(); }
        return ok(arr);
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
        JSONObject store = o.optJSONObject("store");
        if (store == null) return fail("store required");
        JSONArray attempts = store.optJSONArray("attempts");
        JSONArray sessions = store.optJSONArray("sessions");
        db.beginTransaction();
        try {
            for (int i = 0; attempts != null && i < attempts.length(); i++) {
                JSONObject a = attempts.getJSONObject(i);
                ContentValues v = new ContentValues();
                v.put("id", a.optString("id")); v.put("token", a.optString("token", null)); v.put("qid", a.optString("qid"));
                v.put("session_id", a.optString("session_id", null));
                v.put("answer", a.optJSONObject("answer") == null ? "{}" : a.optJSONObject("answer").toString());
                v.put("is_correct", a.optInt("is_correct", 0));
                v.put("submitted_at", a.optLong("submitted_at", 0));
                if (a.has("started_at") && !a.isNull("started_at")) v.put("started_at", a.optLong("started_at")); else v.putNull("started_at");
                if (a.has("duration_ms") && !a.isNull("duration_ms")) v.put("duration_ms", a.optLong("duration_ms")); else v.putNull("duration_ms");
                if (a.has("attempt_number") && !a.isNull("attempt_number")) v.put("attempt_number", a.optInt("attempt_number")); else v.putNull("attempt_number");
                if (a.has("is_first") && !a.isNull("is_first")) v.put("is_first", a.optInt("is_first")); else v.putNull("is_first");
                v.put("source", a.optString("source", "legacy"));
                v.put("legacy", a.optInt("legacy", 0));
                v.put("meta", a.optJSONObject("meta") == null ? "{}" : a.optJSONObject("meta").toString());
                v.put("created_at", now());
                db.insertWithOnConflict("attempts", null, v, SQLiteDatabase.CONFLICT_IGNORE);
            }
            for (int i = 0; sessions != null && i < sessions.length(); i++) {
                JSONObject s = sessions.getJSONObject(i);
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
            JSONObject qs = store.optJSONObject("qstats");
            if (qs != null) {
                java.util.Iterator<String> it = qs.keys();
                while (it.hasNext()) {
                    String qid = it.next(); JSONObject q = qs.getJSONObject(qid);
                    ContentValues v = new ContentValues();
                    v.put("qid", qid); v.put("n", q.optInt("n", 0)); v.put("n_since", q.optInt("nSince", 0));
                    v.put("legacy", q.optInt("legacy", 0));
                    if (q.has("first_at") && !q.isNull("first_at")) v.put("first_at", q.optLong("first_at")); else v.putNull("first_at");
                    if (q.has("first_correct") && !q.isNull("first_correct")) v.put("first_correct", q.optInt("first_correct")); else v.putNull("first_correct");
                    db.insertWithOnConflict("qstats", null, v, SQLiteDatabase.CONFLICT_REPLACE);
                }
            }
            setMeta(db, "migrated", "1");
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        return ok(new JSONObject().put("skipped", false).put("attempts", count(db, "attempts")));
    }


    /** Merge a v2 sync bundle. Existing rows win; qstats are rebuilt from the union. */
    private static String importBundle(SQLiteDatabase db, JSONObject o) throws Exception {
        JSONObject store = o.optJSONObject("store");
        if (store == null) return fail("store required");
        int before = count(db, "attempts");
        setMeta(db, "migrated", "0");
        String raw = importLegacy(db, o);
        JSONObject r = new JSONObject(raw);
        if (!r.optBoolean("ok", false)) return raw;
        db.beginTransaction();
        try {
            org.json.JSONArray da = store.optJSONArray("deleted_attempts");
            if (da != null) for (int i = 0; i < da.length(); i++) {
                Object x = da.opt(i); String id = x instanceof String ? (String) x : (x instanceof org.json.JSONObject ? ((org.json.JSONObject) x).optString("id") : "");
                if (id != null && id.length() > 0) db.delete("attempts", "id=?", new String[]{id});
            }
            org.json.JSONArray ds = store.optJSONArray("deleted_sessions");
            if (ds != null) for (int i = 0; i < ds.length(); i++) {
                Object x = ds.opt(i); String id = x instanceof String ? (String) x : (x instanceof org.json.JSONObject ? ((org.json.JSONObject) x).optString("id") : "");
                if (id != null && id.length() > 0) db.delete("sessions", "id=?", new String[]{id});
            }
            org.json.JSONArray dta = store.optJSONArray("deleted_attempts");
            if (dta != null) for (int i = 0; i < dta.length(); i++) {
                Object x = dta.opt(i); String id = x instanceof String ? (String) x : (x instanceof org.json.JSONObject ? ((org.json.JSONObject) x).optString("id") : "");
                if (id != null && id.length() > 0) { ContentValues v = new ContentValues(); v.put("kind", "attempt"); v.put("id", id); v.put("at", now()); db.insertWithOnConflict("deletions", null, v, SQLiteDatabase.CONFLICT_REPLACE); }
            }
            org.json.JSONArray dts = store.optJSONArray("deleted_sessions");
            if (dts != null) for (int i = 0; i < dts.length(); i++) {
                Object x = dts.opt(i); String id = x instanceof String ? (String) x : (x instanceof org.json.JSONObject ? ((org.json.JSONObject) x).optString("id") : "");
                if (id != null && id.length() > 0) { ContentValues v = new ContentValues(); v.put("kind", "session"); v.put("id", id); v.put("at", now()); db.insertWithOnConflict("deletions", null, v, SQLiteDatabase.CONFLICT_REPLACE); }
            }
            db.delete("qstats", null, null);
            db.execSQL("INSERT INTO qstats(qid,n,n_since,legacy,first_at,first_correct) " +
                    "SELECT qid,COUNT(*),SUM(CASE WHEN legacy=0 THEN 1 ELSE 0 END)," +
                    "CASE WHEN SUM(CASE WHEN legacy=0 THEN 1 ELSE 0 END)=0 THEN 1 ELSE 0 END," +
                    "MIN(submitted_at),(SELECT is_correct FROM attempts a2 WHERE a2.qid=a.qid ORDER BY submitted_at,id LIMIT 1) " +
                    "FROM attempts a GROUP BY qid");
            db.execSQL("INSERT OR IGNORE INTO tokens(token,attempt_id,at) SELECT token,id,created_at FROM attempts WHERE token IS NOT NULL AND token<>''");
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        setMeta(db, "migrated", "1");
        return ok(new JSONObject().put("attempts", count(db, "attempts") - before)
                .put("sessions", count(db, "sessions")));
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
