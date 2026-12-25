package com.chernobyl.kitkat;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * ADR-028, pure: the words and the order of a session's sub-agents, background
 * tasks, plans and hooks. Port of apps/mobile/src/utils/work.ts, held to the
 * same cases by ComposerTest.
 */
public final class Work {
    private Work() { }

    /** The badge for a status; null for "done", which needs none. */
    public static String badge(String status) {
        return status.equals("running") ? "Live" : status.equals("done") ? null : status.equals("failed") ? "Failed"
                : status.equals("stopped") ? "Stopped" : "Ended";
    }

    /** "35 s", "4 min", "1 h 12 min", "2 days". */
    public static String took(long ms) {
        long s = Math.max(0, Math.round(ms / 1000.0)), min = s / 60, h = min / 60;
        if (s < 60) return s + " s";
        if (min < 60) return min + " min";
        if (h < 48) return h + " h" + (min % 60 > 0 ? " " + min % 60 + " min" : "");
        return h / 24 + " days";
    }

    public static int running(JSONArray list) {
        int n = 0;
        for (int i = 0; i < list.length(); i++) if ("running".equals(list.optJSONObject(i).optString("status"))) n++;
        return n;
    }

    /** One sub-agent and how deep it hangs under the one that started it. */
    public static final class Row {
        public final JSONObject agent;
        public final int depth;
        Row(JSONObject a, int d) { agent = a; depth = d; }
    }

    /**
     * Each sub-agent right under the one that started it. A family with somebody
     * at work comes first, then the newest. A parent that is not in the list (the
     * computer sends the newest only) leaves its children at the top.
     */
    public static List<Row> agentTree(JSONArray agents) {
        Set<String> ids = new HashSet<String>();
        List<JSONObject> all = new ArrayList<JSONObject>();
        for (int i = 0; i < agents.length(); i++) {
            all.add(agents.optJSONObject(i));
            ids.add(all.get(i).optString("id"));
        }
        Map<String, List<JSONObject>> under = new HashMap<String, List<JSONObject>>();
        for (JSONObject a : all) {
            String parent = a.optString("parentId");
            if (parent.equals(a.optString("id")) || !ids.contains(parent)) parent = "";
            if (!under.containsKey(parent)) under.put(parent, new ArrayList<JSONObject>());
            under.get(parent).add(a);
        }
        List<Row> rows = new ArrayList<Row>();
        Set<String> seen = new HashSet<String>();
        walk(under.get(""), 0, under, seen, rows);
        // two that name each other as parent hang under nothing: still shown
        walk(all, 0, under, seen, rows);
        return rows;
    }

    private static void walk(List<JSONObject> list, int depth, final Map<String, List<JSONObject>> under, Set<String> seen, List<Row> rows) {
        if (list == null) return;
        List<JSONObject> order = new ArrayList<JSONObject>();
        final Map<JSONObject, Boolean> works = new HashMap<JSONObject, Boolean>();
        for (JSONObject a : list) if (!seen.contains(a.optString("id"))) {
            order.add(a);
            works.put(a, works(a, under, new HashSet<String>()));
        }
        Collections.sort(order, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject x, JSONObject y) {
                int c = works.get(y).compareTo(works.get(x));
                return c != 0 ? c : Double.compare(y.optDouble("startedAt"), x.optDouble("startedAt"));
            }
        });
        for (JSONObject a : order) {
            if (!seen.add(a.optString("id"))) continue;
            rows.add(new Row(a, depth));
            walk(under.get(a.optString("id")), depth + 1, under, seen, rows);
        }
    }

    private static boolean works(JSONObject a, Map<String, List<JSONObject>> under, Set<String> path) {
        if ("running".equals(a.optString("status"))) return true;
        List<JSONObject> children = under.get(a.optString("id"));
        if (children == null || !path.add(a.optString("id"))) return false;
        for (JSONObject c : children) if (works(c, under, path)) return true;
        return false;
    }

    private static final String[] DAYS = {"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
    private static final String[] MONTHS = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};

    /** `4,10` as numbers inside [min, max]; null for anything else. */
    private static int[] numbers(String field, int min, int max) {
        if (!field.matches("[0-9]{1,2}(,[0-9]{1,2})*")) return null;
        String[] p = field.split(",");
        int[] out = new int[p.length];
        for (int i = 0; i < p.length; i++) {
            out[i] = Integer.parseInt(p[i]);
            if (out[i] < min || out[i] > max) return null;
        }
        return out;
    }

    private static String and(List<String> list) {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < list.size(); i++) s.append(i == 0 ? "" : i == list.size() - 1 ? " and " : ", ").append(list.get(i));
        return s.toString();
    }

    /** n of a step field like the one in "every n"; 0 when it is not one. */
    private static int step(String field) {
        return field.matches("[*]/[0-9]{1,2}") ? Integer.parseInt(field.substring(2)) : 0;
    }

    /**
     * A cron line in words, for the shapes people and agents write. Anything else
     * is shown as it is: a wrong sentence would be worse than a technical one.
     */
    public static String cronWords(String cron) {
        String raw = "Timetable " + cron;
        String[] f = cron.trim().split("[ \t]+");
        if (f.length != 5) return raw;
        String m = f[0], h = f[1], dom = f[2], mon = f[3], dow = f[4];
        boolean everyDay = dom.equals("*") && mon.equals("*") && dow.equals("*");
        if (h.equals("*") && everyDay && (m.equals("*") || step(m) == 1)) return "Every minute";
        if (h.equals("*") && everyDay && step(m) > 0) return 60 % step(m) == 0 ? "Every " + step(m) + " minutes" : raw;
        int[] minutes = numbers(m, 0, 59);
        if (minutes == null) return raw;
        List<String> list = new ArrayList<String>();
        for (int x : minutes) list.add(String.format(Locale.US, ":%02d", x));
        String past = and(list);
        if (everyDay && (h.equals("*") || step(h) == 1)) return "Every hour at " + past;
        if (everyDay && step(h) > 0) return 24 % step(h) == 0 ? "Every " + step(h) + " hours at " + past : raw;
        int[] hours = numbers(h, 0, 23);
        if (hours == null) return raw;
        list.clear();
        for (int x : hours) for (int y : minutes) list.add(String.format(Locale.US, "%02d:%02d", x, y));
        String at = " at " + and(list);
        if (everyDay) return "Every day" + at;
        if (dom.equals("*") && mon.equals("*")) {
            if (dow.equals("1-5")) return "Monday to Friday" + at;
            int[] days = numbers(dow, 0, 7);
            if (days == null) return raw;
            list.clear();
            for (int d : days) list.add(DAYS[d % 7]);
            return "Every " + and(list) + at;
        }
        int[] days = numbers(dom, 1, 31), months = numbers(mon, 1, 12);
        if (dow.equals("*") && days != null && days.length == 1 && months != null && months.length == 1) return days[0] + " " + MONTHS[months[0] - 1] + at;
        return raw;
    }

    public static String hookWhen(String event) {
        switch (event) {
            case "PreToolUse": return "Before it uses a tool";
            case "PostToolUse": return "After it used a tool";
            case "PostToolUseFailure": return "After a tool failed";
            case "PermissionRequest": return "When it asks for permission";
            case "UserPromptSubmit": return "When you send a message";
            case "UserPromptExpansion": return "When you use a command";
            case "Notification": return "When it notifies you";
            case "Stop": return "When it finishes an answer";
            case "SubagentStart": return "When a sub-agent starts";
            case "SubagentStop": return "When a sub-agent finishes";
            case "PreCompact": return "Before it shortens the conversation";
            case "PostCompact": return "After it shortened the conversation";
            case "SessionStart": return "When a session starts";
            case "SessionEnd": return "When a session ends";
            default: return event;
        }
    }

    public static String hookFrom(String from) {
        return from.equals("user") ? "Your own" : from.equals("project") ? "This project" : from;
    }

    /** A command goes first in the message; what was already typed stays behind it. */
    public static String withCommand(String typed, String name) {
        return "/" + name + " " + typed.trim().replaceFirst("^/[^ \n]*[ \n]*", "");
    }
}
