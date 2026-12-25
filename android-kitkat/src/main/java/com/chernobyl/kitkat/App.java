package com.chernobyl.kitkat;

import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;
import java.io.IOException;
import java.lang.reflect.Method;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Process-wide state: the stored pairing, the one E2E transport, the Model it
 * feeds, live transcript subscriptions, workspace/git request plumbing and the
 * approval notifications. Everything UI-facing runs on the main thread.
 */
public final class App extends Application {
    static final String TAG = "chernobyl";
    static App app;

    final Handler main = new Handler(Looper.getMainLooper());
    final Model model = new Model();
    SecureStore store;
    Transport transport;
    E2e.Pairing pairing;
    String status = Transport.OFFLINE;
    /** Activities showing: notifications are only posted while none is. */
    int visible;
    /** The session whose conversation is open, or null. */
    String looking;

    interface Change { void changed(); }

    private final List<Change> watchers = new ArrayList<Change>();
    private boolean changePosted;
    private final Set<String> strays = new HashSet<String>();
    private final Map<String, Long> lastSub = new HashMap<String, Long>();
    private final Set<String> resubPending = new HashSet<String>();
    private final Map<String, JSONObject[]> wsResults = new HashMap<String, JSONObject[]>();
    private final Map<String, Result> cmdResults = new HashMap<String, Result>();
    /** ADR-020: the last run per workspace (memory only; output never persisted). */
    final Map<String, Composer.TerminalRun> terminals = new HashMap<String, Composer.TerminalRun>();
    /** ADR-017: photos waiting for the next prompt, per session (memory only, base64 JPEG). */
    final Map<String, List<String>> drafts = new HashMap<String, List<String>>();
    /** What is typed but not sent, per session (memory only): it outlives leaving the conversation. */
    final Map<String, String> typed = new HashMap<String, String>();
    /** The session a spoken message is for, while the tablet's own speech screen is in front. */
    String voiceFor;
    /** The Files screen's workspace and tab (0 files, 1 changes, 2 terminal), kept across re-renders. */
    String filesWs;
    int filesTab;

    @Override
    public void onCreate() {
        super.onCreate();
        app = this;
        store = new SecureStore(this);
        me = new Model.Me(prefs().getString("meName", ""), prefs().getString("mePicture", null), prefs().getLong("meAt", -1));
        start();
    }

    /* ---------------- pairing + transport ---------------- */

    /** Pair with a payload line; a typed token wins over the one it carries. Throws on an invalid payload. */
    void pair(String payload, String typed) throws E2e.E2eException {
        E2e.Pairing p = E2e.parsePairing(payload); // validate before replacing anything
        String token = typed == null || typed.trim().isEmpty() ? p.token : typed;
        store.put("pairing", payload.trim().startsWith("payload:") ? payload.trim().substring(8).trim() : payload.trim());
        store.put("token", token == null || token.trim().isEmpty() ? null : token.trim());
        store.put("psk_override", null);
        prefs().edit().remove("meTold").apply(); // this computer has not heard the name and picture yet
        start();
    }

    /** New access token for the stored pairing (the companion refused the old one with 4001). */
    void setToken(String token) {
        store.put("token", token == null || token.trim().isEmpty() ? null : token.trim());
        start();
    }

    void unpair() {
        stopTransport();
        store.put("pairing", null);
        store.put("token", null);
        store.put("psk_override", null);
        pairing = null;
        model.clear();
        typed.clear();
        changed();
    }

    private void stopTransport() {
        if (transport != null) transport.dispose();
        transport = null;
        status = Transport.OFFLINE;
        ConnService.stop(this);
        // another connection must not answer an old question
        for (String id : new ArrayList<String>(questions.keySet())) answered(id, null, "Not connected");
    }

    void start() {
        stopTransport();
        model.clear();
        String raw = store.get("pairing");
        if (raw == null) { pairing = null; changed(); return; }
        try {
            pairing = E2e.parsePairing(raw);
        } catch (E2e.E2eException e) {
            toast("Stored pairing is invalid: " + e.getMessage());
            pairing = null;
            return;
        }
        String rotated = store.get("psk_override");
        if (rotated != null && Crypto.b64decode(rotated) != null) pairing = pairing.withPsk(Crypto.b64decode(rotated));
        String token = store.get("token");
        List<String> eps = new ArrayList<String>();
        for (String e : pairing.endpoints) {
            try {
                eps.add(token == null ? e : e + (e.contains("?") ? "&" : "?") + "token=" + URLEncoder.encode(token, "UTF-8"));
            } catch (Exception ignored) {
                eps.add(e);
            }
        }
        transport = new Transport(eps, pairing, new Transport.Listener() {
            @Override
            public void onStatus(final String s) {
                main.post(new Runnable() { @Override public void run() { onTransportStatus(s); } });
            }

            @Override
            public void onMessage(final JSONObject m) {
                main.post(new Runnable() { @Override public void run() { onServerMessage(m); } });
            }

            @Override
            public boolean onRekey(String pskB64) {
                // ADR-011 addendum: on disk before the transport acks it
                return store.put("psk_override", pskB64);
            }
        }, OPENER);
        transport.connect();
        ConnService.start(this);
        changed();
    }

    void onTransportStatus(String s) {
        status = s;
        if (Transport.CONNECTED.equals(s)) {
            for (String id : new ArrayList<String>(model.views.keySet())) subscribe(id);
        } else {
            model.synced = false;
        }
        ConnService.update(this);
        changed();
    }

    String statusLabel() {
        if (pairing == null) return "Not paired";
        switch (status) {
            case Transport.CONNECTED: return model.synced ? "Connected" : "Connected, loading…";
            case Transport.CONNECTING: return "Connecting…";
            case Transport.HANDSHAKING: return "Authorizing…";
            case Transport.RECONNECTING: return "Reconnecting…";
            case Transport.DENIED: return "Refused: " + (transport != null ? transport.deniedReason() : "");
            default: return "Offline";
        }
    }

    boolean connected() {
        return Transport.CONNECTED.equals(status);
    }

    /* ---------------- messages ---------------- */

    void onServerMessage(JSONObject m) {
        String type = m.optString("type");
        if (type.equals("transcript") || type.equals("transcript_snapshot")) {
            String sid = m.optString("sessionId");
            Model.View v = model.views.get(sid);
            if (v == null) {
                if (strays.add(sid)) sendQuiet(new JSONObject(map("type", "session_unsubscribe", "commandId", Transport.nextId("sub"), "sessionId", sid)));
                return;
            }
            if (Model.applyTranscript(v, m)) resubscribeSoon(sid);
            changed();
            return;
        }
        if (type.equals("workspace_result")) {
            JSONObject[] slot = wsResults.get(m.optString("commandId"));
            if (slot != null) slot[0] = m.optJSONObject("result");
            return;
        }
        if (type.equals("accounts_result") || type.equals("work_result")) {
            boolean good = type.equals("work_result") ? Model.isWork(m) : Model.accounts(m) != null;
            answered(m.optString("commandId"), good ? m : null, good ? null : "The answer could not be read");
            return;
        }
        if (type.equals("profile")) {
            Model.Me next = me.take(m);
            if (next != me) keep(next, next.at);
            return;
        }
        if (type.equals("terminal_output") || type.equals("terminal_exit") || type.equals("command_result")) {
            for (Composer.TerminalRun run : terminals.values()) if (run.apply(m)) changed();
        }
        if (type.equals("command_result")) {
            Result r = cmdResults.remove(m.optString("commandId"));
            if (r != null) r.done(m, "completed".equals(m.optString("status")) ? null : m.optString("error", m.optString("status")));
        }
        long now = System.currentTimeMillis();
        List<JSONObject> asked = model.pending(now);
        List<JSONObject> was = new ArrayList<JSONObject>(model.sessions);
        if (model.apply(m)) {
            if (type.equals("permission_requested")) notifyApproval(m.optJSONObject("permission"));
            if (type.equals("hello_ack")) {
                introduce(false);
                // what happened while the tablet could not hear it
                for (JSONObject p : asked) {
                    JSONObject after = model.permission(p.optString("id"));
                    if (after == null || !Model.isPending(after, now)) cancelNotification(p.optString("id"));
                }
                int missed = 0;
                for (JSONObject p : model.pending(now)) if (Model.byId(asked, p.optString("id")) == null && missed++ < 3) notifyApproval(p);
                for (JSONObject s : model.sessions) finished(Model.byId(was, s.optString("id")), s);
            }
            if (type.equals("permission_resolved") && m.optJSONObject("permission") != null) {
                cancelNotification(m.optJSONObject("permission").optString("id"));
                audit(m.optJSONObject("permission"));
            }
            JSONObject s = type.equals("session_updated") ? m.optJSONObject("session") : null;
            // not after a reconnect: several at once would queue up over the screen
            if (s != null && finished(Model.byId(was, s.optString("id")), s) && visible > 0 && setting("sessionAlerts")
                    && !s.optString("id").equals(looking)) toast("Finished: " + Ui.ellipsize(s.optString("title", "Session"), 60));
            changed();
        }
    }

    /** when each running turn began */
    private final Map<String, Long> began = new HashMap<String, Long>();

    /** Alerts when a session just finished its work and that is news (then true). */
    private boolean finished(JSONObject before, JSONObject s) {
        String id = s.optString("id");
        long now = System.currentTimeMillis();
        if (Model.busy(s)) {
            if (!began.containsKey(id)) began.put(id, now);
            return false;
        }
        Long since = began.remove(id);
        if (!Model.justFinished(before, s)) return false;
        boolean fromPc = s.optBoolean("livePc") || before.optBoolean("livePc");
        if (fromPc && since != null && now - since < Model.PC_TURN_WORTH_MS) return false;
        notifySession(s);
        return true;
    }

    void watch(Change c) { watchers.add(c); }

    void unwatch(Change c) { watchers.remove(c); }

    /** Coalesced UI refresh: at most one per 120 ms while text streams. */
    void changed() {
        if (changePosted) return;
        changePosted = true;
        main.postDelayed(new Runnable() {
            @Override
            public void run() {
                changePosted = false;
                for (Change c : new ArrayList<Change>(watchers)) c.changed();
            }
        }, 120);
    }

    /* ---------------- commands ---------------- */

    interface Result { void done(JSONObject reply, String error); }

    static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new HashMap<String, Object>();
        for (int i = 0; i < kv.length; i += 2) if (kv[i + 1] != null) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    static JSONObject msg(String type, Object... kv) {
        JSONObject o = new JSONObject(map(kv));
        try {
            o.put("type", type);
            o.put("commandId", Transport.nextId(type.startsWith("session_") ? "sub" : "cmd"));
        } catch (Exception ignored) { }
        return o;
    }

    /** Ack callback on the main thread. */
    void send(JSONObject m, final Result r) {
        if (transport == null) { r.done(null, "offline"); return; }
        transport.send(m, new Transport.AckCallback() {
            @Override
            public void done(final JSONObject ack, final String error) {
                main.post(new Runnable() { @Override public void run() { r.done(ack, error); } });
            }
        });
    }

    private void sendQuiet(JSONObject m) {
        send(m, new Result() { @Override public void done(JSONObject reply, String error) { } });
    }

    /**
     * A user command: ack errors toast; "offline" means nothing was sent; a lost
     * ack is an UNKNOWN outcome, never claimed as failed (mandate section 9).
     */
    void command(JSONObject m, final String okToast, final Result r) {
        send(m, new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack != null && !ack.optBoolean("ok")) toast(ack.optString("error", "Command rejected"));
                else if (ack != null && okToast != null) toast(okToast);
                else if ("offline".equals(error)) toast("Host unreachable — nothing was sent");
                else if (error != null) toast("Outcome unknown — the host may have run it");
                if (r != null) r.done(ack, error);
            }
        });
    }

    /** ADR-016 read: its workspace_result arrives right before the ack. */
    void query(final JSONObject m, final Result r) {
        final String id = m.optString("commandId");
        final JSONObject[] slot = new JSONObject[1];
        wsResults.put(id, slot);
        send(m, new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                wsResults.remove(id);
                if (ack == null) r.done(null, error);
                else if (!ack.optBoolean("ok")) r.done(null, ack.optString("error", "refused by the companion"));
                else if (slot[0] == null) r.done(null, "the companion sent no result");
                else r.done(slot[0], null);
            }
        });
    }

    /* ---------------- who the person is, what the tablet is called (data/profile.ts) ---------------- */

    /** ADR-029: kept on this tablet, app-private; the newest change on any of the person's devices wins. */
    Model.Me me;

    private void keep(Model.Me next, long told) {
        me = next;
        prefs().edit().putString("meName", me.name).putString("mePicture", me.picture).putLong("meAt", me.at).putLong("meTold", told).apply();
        changed();
    }

    void editMe(String name, String picture) {
        Model.Me next = me.edit(name, picture, System.currentTimeMillis());
        if (next == me) return;
        keep(next, prefs().getLong("meTold", -1));
        introduceSoon();
    }

    void nameTablet(String name) {
        prefs().edit().putString("tabletName", name).apply();
        introduceSoon();
    }

    /** A second after the last letter of a name, not once per letter. */
    private void introduceSoon() {
        main.removeCallbacks(introduction);
        main.postDelayed(introduction, 1000);
    }

    private final Runnable introduction = new Runnable() {
        @Override public void run() { introduce(false); }
    };

    /**
     * After every connect and every change; nothing to tell the person: the next
     * connect sends it again. The name and picture go only when they are news or
     * when Settings `asks` for newer ones, because profile_set must also carry a
     * theme, which this app has none of, and the computer follows the last one it hears.
     */
    void introduce(boolean asks) {
        if (!connected() || !model.synced) return;
        // ADR-032: the computer lists this tablet by its name, or its model until it has one
        if (model.has("devices.v1")) sendQuiet(msg("device_set", "name",
                Model.tabletName(prefs().getString("tabletName", ""), android.os.Build.MANUFACTURER, android.os.Build.MODEL)));
        final long at = me.at;
        if (!model.has("profile.v2") || !asks && at <= prefs().getLong("meTold", -1)) return;
        send(msg("profile_set", "name", me.name, "theme", "system", "at", Math.max(at, 0), "picture", me.picture), new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack != null && ack.optBoolean("ok")) prefs().edit().putLong("meTold", Math.max(at, prefs().getLong("meTold", -1))).apply();
            }
        });
    }

    /* ---------------- questions with one answer (data/ask.ts) ---------------- */

    private final Map<String, Result> questions = new HashMap<String, Result>();

    /** A question whose answer is a message of its own, before or after its ack. Nothing of it is stored or logged. */
    void ask(JSONObject m, long withinMs, Result r) {
        final String id = m.optString("commandId"), pc = Ui.capital(model.computer(null));
        questions.put(id, r);
        send(m, new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack == null) answered(id, null, "Can’t reach " + model.computer(null));
                else if (!ack.optBoolean("ok")) answered(id, null, ack.optString("error", pc + " did not answer"));
            }
        });
        main.postDelayed(new Runnable() {
            @Override public void run() { answered(id, null, pc + " did not answer in time"); }
        }, withinMs);
    }

    private void answered(String id, JSONObject reply, String error) {
        Result r = questions.remove(id);
        if (r != null) r.done(reply, error);
    }

    /** ADR-016 change: resolves with its one command_result (null reply = no result to show). */
    void change(JSONObject m, final Result r) {
        final String id = m.optString("commandId");
        cmdResults.put(id, r);
        command(m, null, new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack == null || !ack.optBoolean("ok") || ack.optBoolean("duplicate")) {
                    if (cmdResults.remove(id) != null) r.done(null, ack == null ? error : ack.optString("error", null));
                }
            }
        });
        main.postDelayed(new Runnable() {
            @Override
            public void run() {
                Result left = cmdResults.remove(id);
                if (left != null) left.done(null, "no result yet — the outcome is unknown");
            }
        }, 150_000);
    }

    /* ---------------- terminal (ADR-020) ---------------- */

    /** Starts a run; its output and exit arrive by commandId (to this connection only). */
    void runTerminal(String workspaceId, String command) {
        JSONObject m = msg("terminal_run", "workspaceId", workspaceId, "command", command);
        final Composer.TerminalRun run = new Composer.TerminalRun(m.optString("commandId"), command);
        terminals.put(workspaceId, run);
        prefs().edit().putString("term_" + workspaceId, new JSONArray(Composer.remember(history(workspaceId), command)).toString()).commit();
        command(m, null, new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack == null || !ack.optBoolean("ok")) {
                    run.refused(ack != null ? ack.optString("error", null) : null);
                    changed();
                }
            }
        });
        changed();
    }

    /** Ack-only; the run's own exit says "Stopped". */
    void stopTerminal(String workspaceId) {
        send(msg("terminal_stop", "workspaceId", workspaceId), new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack == null) toast("Could not reach the PC to stop the command");
                else if (!ack.optBoolean("ok")) toast(ack.optString("error", "Could not stop the command"));
            }
        });
    }

    /** The last 20 command lines of a workspace, newest first (this tablet only). */
    List<String> history(String workspaceId) {
        List<String> out = new ArrayList<String>();
        try {
            JSONArray a = new JSONArray(prefs().getString("term_" + workspaceId, "[]"));
            for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        } catch (Exception ignored) { }
        return out;
    }

    List<String> draft(String sessionId) {
        List<String> d = drafts.get(sessionId);
        if (d == null) drafts.put(sessionId, d = new ArrayList<String>());
        return d;
    }

    /* ---------------- settings + audit ---------------- */

    SharedPreferences prefs() {
        return getSharedPreferences("settings", MODE_PRIVATE);
    }

    /** Alert toggles; on unless turned off in Settings. */
    boolean setting(String key) {
        return prefs().getBoolean(key, true);
    }

    /** Every resolved request, newest first, at most 200 (app-private storage on this tablet). */
    private void audit(JSONObject p) {
        String status = p.optString("status");
        if (status.equals("pending")) return;
        try {
            JSONArray old = new JSONArray(prefs().getString("audit", "[]"));
            String key = p.optString("id") + "#" + p.optInt("revision");
            for (int i = 0; i < old.length(); i++) if (key.equals(old.getJSONObject(i).optString("key"))) return;
            JSONObject a = model.agent(p.optString("agentId"));
            JSONArray out = new JSONArray().put(new JSONObject().put("key", key)
                    .put("agent", a != null ? a.optString("name", "Agent") : "Agent").put("command", p.optString("command"))
                    .put("decision", p.optString("decision", status)).put("risk", p.optString("risk"))
                    .put("fromPc", p.optBoolean("fromPc")).put("ts", p.optLong("decidedAt", System.currentTimeMillis())));
            for (int i = 0; i < old.length() && out.length() < 200; i++) out.put(old.get(i));
            prefs().edit().putString("audit", out.toString()).commit();
        } catch (Exception ignored) { }
    }

    List<JSONObject> auditRows() {
        List<JSONObject> out = new ArrayList<JSONObject>();
        try {
            JSONArray a = new JSONArray(prefs().getString("audit", "[]"));
            for (int i = 0; i < a.length(); i++) out.add(a.getJSONObject(i));
        } catch (Exception ignored) { }
        return out;
    }

    /* ---------------- live transcript subscriptions (data/live.ts) ---------------- */

    Model.View openView(String sessionId) {
        strays.remove(sessionId);
        Model.View v = model.views.get(sessionId);
        if (v == null) {
            v = new Model.View();
            model.views.put(sessionId, v);
        }
        if (connected()) subscribe(sessionId);
        return v;
    }

    void closeView(String sessionId) {
        if (model.views.remove(sessionId) != null && connected())
            sendQuiet(msg("session_unsubscribe", "sessionId", sessionId));
    }

    private void subscribe(final String sessionId) {
        final Model.View v = model.views.get(sessionId);
        if (v == null) return;
        lastSub.put(sessionId, System.currentTimeMillis());
        JSONObject m = msg("session_subscribe", "sessionId", sessionId);
        try {
            if (!v.epoch.isEmpty()) m.put("epoch", v.epoch).put("afterSeq", v.seq);
        } catch (Exception ignored) { }
        send(m, new Result() {
            @Override
            public void done(JSONObject ack, String error) {
                if (ack != null && model.views.get(sessionId) == v) {
                    v.error = ack.optBoolean("ok") ? null : ack.optString("error", "refused by the companion");
                    changed();
                }
            }
        });
    }

    /** A gap or a new epoch: re-subscribe from the cursor, at most once a second. */
    private void resubscribeSoon(final String sessionId) {
        if (!resubPending.add(sessionId)) return;
        Long last = lastSub.get(sessionId);
        long wait = Math.max(0, (last == null ? 0 : last) + 1000 - System.currentTimeMillis());
        main.postDelayed(new Runnable() {
            @Override
            public void run() {
                resubPending.remove(sessionId);
                subscribe(sessionId);
            }
        }, wait);
    }

    /* ---------------- notifications ---------------- */

    static final int SERVICE_NOTE = 1;

    private int noteId(String permissionId) {
        return 1000 + (permissionId.hashCode() & 0xffffff);
    }

    void notifyApproval(JSONObject p) {
        if (p == null || visible > 0 || !setting("approvalAlerts") || !Model.isPending(p, System.currentTimeMillis())
                || Model.answersItself(p, model.session(p.optString("sessionId")))) return;
        JSONObject a = model.agent(p.optString("agentId"));
        String who = a != null ? a.optString("name", "Agent") : "Agent";
        Intent open = new Intent(this, MainActivity.class).putExtra("sessionId", p.optString("sessionId"))
                .putExtra("permissionId", p.optString("id")).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, noteId(p.optString("id")), open,
                PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        String detail = (p.optString("title").contains(" wants ") ? p.optString("title")
                : who + " wants to " + p.optString("title").toLowerCase(java.util.Locale.ROOT)) + ": " + p.optString("command");
        String title = p.optBoolean("fromPc") ? "Approval needed (PC session)" : "Approval needed";
        Notification.Builder b = new Notification.Builder(this).setSmallIcon(R.drawable.ic_note)
                .setContentTitle(title)
                // API 21+: the command shows only on an unlocked screen; the lock screen gets the public version.
                // API 19/20 have no lock-screen visibility, so the body there never holds the command.
                .setContentText(android.os.Build.VERSION.SDK_INT >= 21 ? detail : "Approval needed")
                .setContentIntent(pi).setAutoCancel(true).setDefaults(Notification.DEFAULT_ALL)
                .setPriority(Notification.PRIORITY_HIGH);
        if (android.os.Build.VERSION.SDK_INT >= 21) {
            b.setVisibility(Notification.VISIBILITY_PRIVATE);
            b.setPublicVersion(new Notification.Builder(this).setSmallIcon(R.drawable.ic_note)
                    .setContentTitle("Approval needed").setContentText("Unlock to see the request").build());
        }
        if (android.os.Build.VERSION.SDK_INT >= 26) b.setChannelId(ConnService.channel(this, "approvals", "Approvals", NotificationManager.IMPORTANCE_HIGH));
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(noteId(p.optString("id")), b.build());
    }

    void notifySession(JSONObject s) {
        if (visible > 0 || !setting("sessionAlerts")) return;
        Intent open = new Intent(this, MainActivity.class).putExtra("sessionId", s.optString("id"))
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int id = 2000 + (s.optString("id").hashCode() & 0xffffff);
        PendingIntent pi = PendingIntent.getActivity(this, id, open,
                PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        Notification.Builder b = new Notification.Builder(this).setSmallIcon(R.drawable.ic_note).setContentTitle("Session finished")
                .setContentText(s.optString("title")).setContentIntent(pi).setAutoCancel(true);
        if (android.os.Build.VERSION.SDK_INT >= 26) b.setChannelId(ConnService.channel(this, "sessions", "Finished sessions", NotificationManager.IMPORTANCE_DEFAULT));
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(id, b.build());
    }

    void cancelNotification(String permissionId) {
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(noteId(permissionId));
    }

    void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    /* ---------------- sockets: TLS 1.2 on KitKat ---------------- */

    /**
     * KitKat supports TLS 1.1/1.2 but leaves them off for client sockets: they are
     * enabled here before the handshake, with the ECDHE AES-GCM suites, SNI, and
     * the platform's hostname check after it (the system trust store decides the
     * certificate; nothing is pinned or skipped).
     */
    static final WebSocket.Opener OPENER = new WebSocket.Opener() {
        @Override
        public Socket open(String host, int port, boolean tls, int timeoutMs) throws IOException {
            Socket raw = new Socket();
            raw.connect(new InetSocketAddress(host, port), timeoutMs);
            if (!tls) return raw;
            try {
                SSLContext ctx = SSLContext.getInstance("TLS");
                ctx.init(null, new TrustManager[] {trust()}, null);
                SSLSocket s = (SSLSocket) ctx.getSocketFactory().createSocket(raw, host, port, true);
                List<String> want = new ArrayList<String>();
                List<String> supported = Arrays.asList(s.getSupportedProtocols());
                for (String p : new String[] {"TLSv1.3", "TLSv1.2"}) if (supported.contains(p)) want.add(p);
                if (want.isEmpty()) throw new IOException("this device has no TLS 1.2");
                s.setEnabledProtocols(want.toArray(new String[0]));
                // only ECDHE + AES-GCM / ChaCha20; a platform with none keeps its own list so the connection still works
                String[] suites = Composer.tlsSuites(s.getSupportedCipherSuites());
                if (suites.length > 0) s.setEnabledCipherSuites(suites);
                else Log.w(TAG, "no ECDHE AES-GCM / ChaCha20 TLS suite on this device: keeping the platform's list");
                try { // SNI: ngrok routes by it
                    Method m = s.getClass().getMethod("setHostname", String.class);
                    m.invoke(s, host);
                } catch (Exception ignored) { }
                s.setSoTimeout(timeoutMs);
                s.startHandshake();
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, s.getSession())) {
                    s.close();
                    throw new SSLPeerUnverifiedException("certificate does not match " + host);
                }
                Log.i(TAG, "TLS " + s.getSession().getProtocol() + " " + s.getSession().getCipherSuite() + " to " + host);
                return s;
            } catch (IOException e) {
                raw.close();
                throw e;
            } catch (Exception e) {
                raw.close();
                throw new IOException(e.toString());
            }
        }
    };

    private static X509TrustManager trust;

    private static X509TrustManager platformTrust(KeyStore ks) throws Exception {
        TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        f.init(ks);
        for (TrustManager t : f.getTrustManagers()) if (t instanceof X509TrustManager) return (X509TrustManager) t;
        throw new IllegalStateException("no X509TrustManager");
    }

    /**
     * The system trust store, plus ISRG Root X1/X2 (res/raw, SHA-256 fingerprints in
     * ADR-019): Android 4.4 predates them, and ngrok's *.ngrok-free.app certificates
     * chain to them. A chain is accepted if either store validates it; nothing is
     * ever skipped, and the hostname is still checked after the handshake.
     */
    static synchronized X509TrustManager trust() throws Exception {
        if (trust != null) return trust;
        final X509TrustManager system = platformTrust(null);
        KeyStore extra = KeyStore.getInstance(KeyStore.getDefaultType());
        extra.load(null, null);
        CertificateFactory cf = CertificateFactory.getInstance("X.509");
        int[] roots = {R.raw.isrg_root_x1, R.raw.isrg_root_x2};
        for (int i = 0; i < roots.length; i++) {
            InputStream in = app.getResources().openRawResource(roots[i]);
            try {
                extra.setCertificateEntry("isrg" + i, cf.generateCertificate(in));
            } finally {
                in.close();
            }
        }
        final X509TrustManager bundled = platformTrust(extra);
        trust = new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                system.checkClientTrusted(chain, auth);
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                try {
                    system.checkServerTrusted(chain, auth);
                } catch (CertificateException e) {
                    bundled.checkServerTrusted(chain, auth);
                }
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return system.getAcceptedIssuers();
            }
        };
        return trust;
    }

    static Context ctx() {
        return app;
    }
}
