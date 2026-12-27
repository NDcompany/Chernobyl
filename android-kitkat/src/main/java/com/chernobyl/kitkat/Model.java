package com.chernobyl.kitkat;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * App state folded from the companion's messages: the snapshot reducer
 * (apps/mobile/src/data/reducer.ts), its selectors, and one transcript view per
 * open conversation (packages/protocol/src/transcript.ts). Memory only: nothing
 * here is ever persisted (threat model T2). Main thread only.
 */
public final class Model {
    public final List<JSONObject> hosts = new ArrayList<JSONObject>();
    public final List<JSONObject> agents = new ArrayList<JSONObject>();
    public final List<JSONObject> sessions = new ArrayList<JSONObject>();
    public final List<JSONObject> permissions = new ArrayList<JSONObject>();
    public final List<JSONObject> activity = new ArrayList<JSONObject>();
    public final List<String> features = new ArrayList<String>();
    /** A hello_ack arrived on this connection (before it: nothing to show yet). */
    public boolean synced;
    public final Map<String, View> views = new HashMap<String, View>();
    /** ADR-027: the last accounts_result of this pairing and when it came; null before one. */
    public List<JSONObject> accounts;
    public long accountsAt;

    public void clear() {
        accounts = null;
        hosts.clear();
        agents.clear();
        sessions.clear();
        permissions.clear();
        activity.clear();
        features.clear();
        views.clear();
        synced = false;
    }

    private static void fill(List<JSONObject> list, JSONArray arr) {
        list.clear();
        if (arr == null) return;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && o.opt("id") instanceof String) list.add(o);
        }
    }

    /** reducer.ts upsert: replace in place, or insert at the front. */
    static void upsert(List<JSONObject> list, JSONObject item) {
        if (item == null || !(item.opt("id") instanceof String)) return;
        String id = item.optString("id");
        for (int i = 0; i < list.size(); i++) {
            if (id.equals(list.get(i).optString("id"))) {
                list.set(i, item);
                return;
            }
        }
        list.add(0, item);
    }

    /* ---------------- answers to a question of ours (packages/protocol isServerMessage) ---------------- */

    /** `id:s` a text that is not empty, `title:t` any text, `asOf:n` a number, `on:b` yes or no; `?` after it: may be missing. */
    private static boolean shaped(JSONObject o, String... fields) {
        if (o == null) return false;
        for (String f : fields) {
            Object v = o.opt(f.substring(0, f.indexOf(':')));
            if (v == null && f.endsWith("?")) continue;
            char kind = f.charAt(f.indexOf(':') + 1);
            boolean ok = kind == 'n' ? v instanceof Number && !Double.isNaN(((Number) v).doubleValue()) && !Double.isInfinite(((Number) v).doubleValue())
                    : kind == 'b' ? v instanceof Boolean : v instanceof String && (kind == 't' || !((String) v).isEmpty());
            if (!ok) return false;
        }
        return true;
    }

    /** Every entry of the list `key` is an object with these fields. */
    private static boolean listOf(JSONObject o, String key, String... fields) {
        JSONArray a = o == null ? null : o.optJSONArray(key);
        if (a == null) return false;
        for (int i = 0; i < a.length(); i++) if (!shaped(a.optJSONObject(i), fields)) return false;
        return true;
    }

    /** ADR-027: the entries of an accounts_result, or null when it is not one. */
    public static List<JSONObject> accounts(JSONObject m) {
        if (!listOf(m, "accounts", "agentId:s", "asOf:n", "email:s?", "organization:s?", "plan:s?", "error:s?")) return null;
        List<JSONObject> out = new ArrayList<JSONObject>();
        JSONArray a = m.optJSONArray("accounts");
        for (int i = 0; i < a.length(); i++) {
            if (!listOf(a.optJSONObject(i), "limits", "label:s", "usedPercent:n", "resetsAt:n?")) return null;
            if (a.optJSONObject(i).has("signIns") && !listOf(a.optJSONObject(i), "signIns", "id:s", "name:s", "active:b")) return null;
            out.add(a.optJSONObject(i));
        }
        return out;
    }

    /** ADR-028: a whole work_result, about the session or about one of its sub-agents. */
    public static boolean isWork(JSONObject m) {
        if (m.has("agentId")) {
            JSONObject t = m.optJSONObject("transcript");
            return shaped(m, "agentId:s") && shaped(t, "truncatedBefore:b") && t.optJSONArray("items") != null && t.optJSONArray("turns") != null;
        }
        JSONObject w = m.optJSONObject("work");
        return shaped(w, "asOf:n", "agentsTotal:n")
                && listOf(w, "agents", "id:s", "kind:s", "title:t", "status:s", "startedAt:n", "endedAt:n?", "model:s?", "parentId:s?", "group:s?")
                && listOf(w, "tasks", "id:s", "kind:s", "title:t", "status:s", "startedAt:n", "endedAt:n?")
                && listOf(w, "schedules", "id:s", "title:t", "recurring:b", "cron:s?", "nextAt:n?")
                && listOf(w, "hooks", "event:s", "runs:t", "from:s", "matcher:s?") && listOf(w, "commands", "name:s", "description:s?");
    }

    /** Folds one server message; returns false for messages that change nothing here. */
    public boolean apply(JSONObject m) {
        String type = m.optString("type");
        switch (type) {
            case "hello_ack":
            case "state": {
                JSONObject s = m.optJSONObject("snapshot");
                if (s == null) return false;
                fill(hosts, s.optJSONArray("hosts"));
                fill(agents, s.optJSONArray("agents"));
                fill(sessions, s.optJSONArray("sessions"));
                fill(permissions, s.optJSONArray("permissions"));
                fill(activity, s.optJSONArray("activity"));
                if (type.equals("hello_ack")) {
                    features.clear();
                    JSONArray f = m.optJSONArray("features");
                    if (f != null) for (int i = 0; i < f.length(); i++) if (f.opt(i) instanceof String) features.add(f.optString(i));
                    synced = true;
                }
                return true;
            }
            case "host_updated":
                upsert(hosts, m.optJSONObject("host"));
                return true;
            case "agent_updated":
                upsert(agents, m.optJSONObject("agent"));
                return true;
            case "session_created":
            case "session_updated":
                upsert(sessions, m.optJSONObject("session"));
                return true;
            case "session_output": {
                JSONObject s = byId(sessions, m.optString("sessionId"));
                if (s == null) return false;
                try {
                    JSONArray out = s.optJSONArray("output");
                    if (out == null) out = new JSONArray();
                    JSONArray lines = m.optJSONArray("lines");
                    if (lines != null) for (int i = 0; i < lines.length(); i++) out.put(lines.opt(i));
                    JSONArray keep = new JSONArray();
                    for (int i = Math.max(0, out.length() - 300); i < out.length(); i++) keep.put(out.opt(i));
                    s.put("output", keep);
                    s.put("progress", m.optInt("progress", s.optInt("progress")));
                    if (m.opt("status") instanceof String) s.put("status", m.optString("status"));
                    s.put("lastActivityAt", System.currentTimeMillis());
                } catch (Exception ignored) {
                    return false;
                }
                return true;
            }
            case "permission_requested":
            case "permission_resolved":
                upsert(permissions, m.optJSONObject("permission"));
                return true;
            case "activity": {
                JSONObject e = m.optJSONObject("event");
                if (e == null) return false;
                activity.add(0, e);
                while (activity.size() > 80) activity.remove(activity.size() - 1);
                return true;
            }
            case "transcript":
            case "transcript_snapshot":
                return true; // folded per view by the caller (needs resubscribe handling)
            default:
                return false;
        }
    }

    /* ---------------- selectors (selectors.ts) ---------------- */

    public static JSONObject byId(List<JSONObject> list, String id) {
        if (id == null) return null;
        for (JSONObject o : list) if (id.equals(o.optString("id"))) return o;
        return null;
    }

    public JSONObject agent(String id) {
        return byId(agents, id);
    }

    public JSONObject session(String id) {
        return byId(sessions, id);
    }

    public JSONObject permission(String id) {
        return byId(permissions, id);
    }

    public static boolean isPending(JSONObject p, long now) {
        return "pending".equals(p.optString("status")) && now < p.optLong("expiresAt", Long.MAX_VALUE);
    }

    public List<JSONObject> pending(long now) {
        List<JSONObject> out = new ArrayList<JSONObject>();
        for (JSONObject p : permissions) if (isPending(p, now)) out.add(p);
        return out;
    }

    /** Requests that wait for the person; those the computer answers itself (ADR-026) do not. */
    public int waiting(long now) {
        int n = 0;
        for (JSONObject p : pending(now)) if (!answersItself(p, session(p.optString("sessionId")))) n++;
        return n;
    }

    /** What to call the computer in a sentence: its own name, or "your computer" (data/computer.ts). */
    public String computer(String hostId) {
        JSONObject host = byId(hosts, hostId);
        String name = host == null ? "" : host.optString("name");
        // each agent reports its own host; the same name is the same computer
        if (name.isEmpty()) for (JSONObject h : hosts) {
            if (!name.isEmpty() && !name.equals(h.optString("name"))) return "your computer";
            name = h.optString("name");
        }
        return name.isEmpty() ? "your computer" : name;
    }

    /** "samsung", "SM-T531" as "Samsung SM-T531" (utils/format.ts deviceName). */
    public static String deviceName(String maker, String model) {
        String a = maker == null ? "" : maker.trim(), b = model == null ? "" : model.trim();
        String s = (b.toLowerCase(java.util.Locale.ROOT).startsWith(a.toLowerCase(java.util.Locale.ROOT)) ? b : a + " " + b)
                .replaceAll("[^ -~]", "").replaceAll(" +", " ").trim();
        if (s.length() > 60) s = s.substring(0, 60).trim();
        return s.isEmpty() ? "Tablet" : Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    /** What the person calls this tablet, as the protocol takes it (isDeviceName); its maker and model until then. */
    public static String tabletName(String chosen, String maker, String model) {
        String own = chosen.replaceAll("[\\p{Z}\\p{Cc}\\p{Cf}]+", " ").trim();
        return own.isEmpty() || own.length() > 60 ? deviceName(maker, model) : own;
    }

    /* ---------------- who the person is (data/profile.ts, ADR-029) ---------------- */

    /** The person's name and picture (base64 JPEG or null) and when they were last changed; `at` -1 before anything was. */
    public static final class Me {
        public final String name, picture;
        public final long at;

        public Me(String name, String picture, long at) {
            this.name = name;
            this.picture = picture;
            this.at = at;
        }

        /** A change made here: always newer than what it changes, whatever the clock says. This one when nothing changed. */
        public Me edit(String newName, String newPicture, long now) {
            String n = newName.replaceAll("[\\p{Cc}]+", " ").trim();
            boolean same = newPicture == null ? picture == null : newPicture.equals(picture);
            return same && n.equals(name) ? this : new Me(n, newPicture, Math.max(now, Math.max(at, 0) + 1));
        }

        /** What another device of the person says, when it is newer or nothing is known here; else this one. */
        public Me take(JSONObject m) {
            if (!shaped(m, "name:t", "picture:s?", "at:n")) return this;
            double when = m.optDouble("at");
            String n = m.optString("name"), p = m.has("picture") ? m.optString("picture") : null;
            if (when < 0 || when > 9007199254740991d || when != Math.floor(when) || n.length() > 80 || n.matches("(?s).*\\p{Cc}.*")
                    || p != null && (p.length() > 60_000 || !p.matches("/9j/[A-Za-z0-9+/]+={0,2}"))) return this;
            boolean nothingHere = name.isEmpty() && picture == null && at < 0;
            return when > Math.max(at, 0) || nothingHere ? new Me(n, p, (long) when) : this;
        }
    }

    /* ---------------- what is worth an alert (utils/alerts.ts) ---------------- */

    /** Someone typing on the computer sits right there: only a turn this long is news. */
    public static final long PC_TURN_WORTH_MS = 60000;

    static boolean busy(JSONObject s) {
        return s != null && ("running".equals(s.optString("status")) || "waiting".equals(s.optString("status")));
    }

    /** A turn just ended by itself. Stopped by the person is not news. */
    public static boolean justFinished(JSONObject before, JSONObject after) {
        return busy(before) && ("completed".equals(after.optString("status")) || "idle".equals(after.optString("status")));
    }

    /** The computer answers this one by itself (ADR-026); questions, plans and one-way requests still need the person. */
    public static boolean answersItself(JSONObject p, JSONObject session) {
        if (session == null || !session.optBoolean("autoApprove")) return false;
        JSONObject d = p.optJSONObject("detail");
        String kind = d == null ? "" : d.optString("kind");
        if (kind.equals("question") || kind.equals("plan")) return false;
        JSONArray can = p.optJSONArray("supportedDecisions");
        for (int i = 0; can != null && i < can.length(); i++) if ("approve-once".equals(can.optString(i))) return true;
        return false;
    }

    /** Pending requests of one session. */
    public List<JSONObject> pendingFor(String sessionId, long now) {
        List<JSONObject> out = new ArrayList<JSONObject>();
        for (JSONObject p : permissions) if (isPending(p, now) && sessionId.equals(p.optString("sessionId"))) out.add(p);
        return out;
    }

    public List<JSONObject> sessionsByActivity() {
        List<JSONObject> out = new ArrayList<JSONObject>(sessions);
        Collections.sort(out, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                long x = a.optLong("lastActivityAt", a.optLong("createdAt")), y = b.optLong("lastActivityAt", b.optLong("createdAt"));
                return x < y ? 1 : x > y ? -1 : 0;
            }
        });
        return out;
    }

    public int count(List<JSONObject> list, String field, String value) {
        int n = 0;
        for (JSONObject o : list) if (value.equals(o.optString(field))) n++;
        return n;
    }

    public boolean hasSimulated() {
        for (JSONObject h : hosts) if (h.optBoolean("simulated")) return true;
        for (JSONObject a : agents) if (a.optBoolean("simulated")) return true;
        return false;
    }

    public boolean has(String feature) {
        return features.contains(feature);
    }

    /** All workspaces any live agent advertises, keyed by id (ADR-016 workspace ids). */
    public List<JSONObject> workspaces() {
        List<JSONObject> out = new ArrayList<JSONObject>();
        List<String> seen = new ArrayList<String>();
        for (JSONObject a : agents) {
            JSONObject live = a.optJSONObject("live");
            JSONArray ws = live == null ? null : live.optJSONArray("workspaces");
            if (ws == null) continue;
            for (int i = 0; i < ws.length(); i++) {
                JSONObject w = ws.optJSONObject(i);
                if (w != null && !seen.contains(w.optString("id"))) {
                    seen.add(w.optString("id"));
                    out.add(w);
                }
            }
        }
        return out;
    }

    /** The workspace a session runs in (`Session.project` is the workspace path), or null. */
    public JSONObject workspaceForProject(String project) {
        for (JSONObject w : workspaces()) if (w.optString("path").equals(project)) return w;
        return null;
    }

    /* ---------------- transcript view (transcript.ts applyTranscript) ---------------- */

    public static final class View {
        /** '' until the first snapshot. */
        public String epoch = "";
        public long seq;
        public final List<JSONObject> items = new ArrayList<JSONObject>();
        public final Map<String, Integer> index = new HashMap<String, Integer>();
        public final Map<String, JSONObject> turns = new HashMap<String, JSONObject>();
        public JSONObject state = new JSONObject();
        /** McpServerState[] (snapshot `mcp`, replaced by `mcp` ops). */
        public JSONArray mcp = new JSONArray();
        public boolean truncatedBefore;
        /** The companion refused the subscription. */
        public String error;
        /** Bumps on every change (cheap redraw check). */
        public int version;
    }

    static boolean renderable(JSONObject raw) {
        String k = raw.optString("kind");
        if (k.equals("user") || k.equals("text") || k.equals("thinking") || k.equals("notice")) return raw.opt("text") instanceof String;
        if (k.equals("tool")) return raw.optJSONObject("tool") != null && raw.optJSONObject("tool").opt("name") instanceof String;
        if (k.equals("plan")) return raw.optJSONArray("steps") != null;
        return false;
    }

    /** Known well-formed kinds as-is; anything else kept (order, ids) but flagged `unknown`. */
    static JSONObject toViewItem(Object o) {
        if (!(o instanceof JSONObject)) return null;
        JSONObject raw = (JSONObject) o;
        if (!(raw.opt("id") instanceof String) || raw.optString("id").isEmpty()) return null;
        if (renderable(raw)) return raw;
        try {
            JSONObject u = new JSONObject(raw.toString());
            u.put("originalKind", String.valueOf(raw.opt("kind")));
            u.put("kind", "unknown");
            return u;
        } catch (Exception e) {
            return null;
        }
    }

    static void put(View v, JSONObject item) {
        Integer at = v.index.get(item.optString("id"));
        if (at == null) {
            v.index.put(item.optString("id"), v.items.size());
            v.items.add(item);
        } else {
            v.items.set(at, item);
        }
    }

    static void grow(JSONObject item, String field, String text) {
        try {
            String k = item.optString("kind");
            if (k.equals("user") || k.equals("text") || k.equals("thinking") || k.equals("notice")) {
                if (field.equals("text")) item.put("text", item.optString("text") + text);
            } else if (k.equals("tool") && (field.equals("input") || field.equals("output"))) {
                JSONObject t = item.getJSONObject("tool");
                t.put(field, t.optString(field, "") + text);
            }
        } catch (Exception ignored) {
            // plans and unknown items take no deltas
        }
    }

    /**
     * ADR-015 §3.2 rules. Mutates `v`; returns true when the caller must
     * re-send session_subscribe from the view's cursor (gap or new epoch).
     */
    public static boolean applyTranscript(View v, JSONObject msg) {
        if ("transcript_snapshot".equals(msg.optString("type"))) {
            v.items.clear();
            v.index.clear();
            v.turns.clear();
            JSONArray items = msg.optJSONArray("items");
            if (items != null) for (int i = 0; i < items.length(); i++) {
                JSONObject it = toViewItem(items.opt(i));
                if (it != null) put(v, it);
            }
            JSONArray turns = msg.optJSONArray("turns");
            if (turns != null) for (int i = 0; i < turns.length(); i++) {
                JSONObject t = turns.optJSONObject(i);
                if (t != null && t.opt("id") instanceof String) v.turns.put(t.optString("id"), t);
            }
            v.epoch = msg.optString("epoch");
            v.seq = msg.optLong("seq");
            JSONObject st = msg.optJSONObject("state");
            v.state = st != null ? st : new JSONObject();
            JSONArray mcp = msg.optJSONArray("mcp");
            v.mcp = mcp != null ? mcp : new JSONArray();
            v.truncatedBefore = msg.optBoolean("truncatedBefore");
            v.error = null;
            v.version++;
            return false;
        }
        if (!msg.optString("epoch").equals(v.epoch)) return true;
        JSONArray ops = msg.optJSONArray("ops");
        if (ops == null) return false;
        long seq = v.seq;
        int first = -1;
        for (int i = 0; i < ops.length(); i++) {
            JSONObject op = ops.optJSONObject(i);
            if (op != null && op.optLong("seq") > seq) { first = i; break; }
        }
        if (first < 0) return false;
        if (ops.optJSONObject(first).optLong("seq") != seq + 1) return true;
        boolean resubscribe = false;
        for (int i = first; i < ops.length(); i++) {
            JSONObject op = ops.optJSONObject(i);
            if (op == null) continue;
            long s = op.optLong("seq");
            if (s <= seq) continue;
            if (s != seq + 1) { resubscribe = true; break; }
            seq = s;
            String kind = op.optString("op");
            if (kind.equals("item")) {
                JSONObject it = toViewItem(op.opt("item"));
                if (it != null) put(v, it);
            } else if (kind.equals("append")) {
                Integer at = v.index.get(op.optString("id"));
                if (at != null && op.opt("text") instanceof String) grow(v.items.get(at), op.optString("field"), op.optString("text"));
            } else if (kind.equals("turn")) {
                JSONObject t = op.optJSONObject("turn");
                if (t != null && t.opt("id") instanceof String) v.turns.put(t.optString("id"), t);
            } else if (kind.equals("state")) {
                JSONObject st = op.optJSONObject("state");
                if (st != null) v.state = st;
            } else if (kind.equals("mcp")) {
                JSONArray servers = op.optJSONArray("servers");
                if (servers != null) v.mcp = servers;
            }
            // op kinds from a newer companion: their seq still counts
        }
        v.seq = seq;
        v.version++;
        return resubscribe;
    }

    /** The running turn's id, if any (the "working" row). */
    public static JSONObject runningTurn(View v) {
        JSONObject latest = null;
        for (JSONObject t : v.turns.values()) {
            if ("running".equals(t.optString("status")) && (latest == null || t.optLong("startedAt") > latest.optLong("startedAt"))) latest = t;
        }
        return latest;
    }
}
