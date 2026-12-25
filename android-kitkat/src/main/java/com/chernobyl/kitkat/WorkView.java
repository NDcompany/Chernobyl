package com.chernobyl.kitkat;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * ADR-028 Sub-agents and tasks of one session: who works for it, what runs or is
 * planned beside the conversation, its hooks and commands, and one sub-agent's
 * own conversation to read. Asked for only while this page shows, never two
 * questions at once; memory only.
 */
final class WorkView extends LinearLayout {
    /** The first answer can take the computer several seconds: hundreds of small files. */
    private static final long ANSWER_MS = 30_000, EVERY_MS = 5000, AGENT_EVERY_MS = 4000, AFTER_ERROR_MS = 30_000;
    private static final int PAGE = 40, ITEMS = 30;
    final String sessionId;
    private final App app = App.app;
    private final LinearLayout head, page;
    private final ScrollView scroll;
    private final Handler tick = new Handler(Looper.getMainLooper());
    private JSONObject work;
    private String workText = "", error, shown;
    private int tab, agentsShown = PAGE, commandsShown = 8, version, question;
    private boolean loading;
    /** When each may be asked again. */
    private long workDue, itemsDue;
    /** The sub-agent whose conversation shows; null for the lists. */
    private String agentId, agentTitle, itemsText = "", itemsError;
    private List<JSONObject> items;
    private boolean itemsShortened, readWhileRunning;
    private int itemsShown;

    WorkView(Context c, String sessionId) {
        super(c);
        this.sessionId = sessionId;
        setOrientation(VERTICAL);
        int p = Ui.dp(c, 24);
        head = Ui.col(c);
        head.setPadding(p, Ui.dp(c, 16), p, Ui.dp(c, 8));
        addView(head);
        scroll = new ScrollView(c);
        page = Ui.col(c);
        page.setPadding(p, 0, p, p);
        scroll.addView(page);
        addView(scroll, new LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
    }

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            next();
            fill();
            tick.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        tick.post(ticker);
    }

    @Override
    protected void onDetachedFromWindow() {
        tick.removeCallbacks(ticker);
        super.onDetachedFromWindow();
    }

    /** From a sub-agent to the lists; false when the lists already show. */
    boolean back() {
        if (agentId == null) return false;
        open(null, null);
        return true;
    }

    private void open(String id, String title) {
        agentId = id;
        agentTitle = title;
        items = null;
        itemsText = "";
        itemsError = null;
        itemsDue = 0;
        itemsShown = ITEMS;
        readWhileRunning = false;
        // an answer still on its way is for the page that was left
        question++;
        loading = false;
        fill();
        scroll.scrollTo(0, 0);
        next();
    }

    private JSONObject me() {
        JSONArray all = work == null ? new JSONArray() : work.optJSONArray("agents");
        for (int i = 0; i < all.length(); i++) if (all.optJSONObject(i).optString("id").equals(agentId)) return all.optJSONObject(i);
        return null;
    }

    private boolean online() {
        return app.connected() && app.model.synced;
    }

    /** Asks what is due: the open sub-agent's conversation first, then the lists. */
    private void next() {
        long now = System.currentTimeMillis();
        if (!online()) {
            // asked again at once when the computer is back
            error = itemsError = null;
            workDue = itemsDue = 0;
        }
        if (loading || app.visible <= 0 || !online() || !app.model.has("work.v1")) return;
        JSONObject me = me();
        boolean running = me != null && "running".equals(me.optString("status"));
        // read once more after it ended, for its last words
        if (agentId != null && now >= itemsDue && (items == null || running || readWhileRunning)) askItems(running);
        else if (now >= workDue) askWork();
    }

    private void askWork() {
        final int mine = ++question;
        loading = true;
        app.ask(App.msg("work_read", "sessionId", sessionId), ANSWER_MS, new App.Result() {
            @Override
            public void done(JSONObject m, String e) {
                JSONObject w = m == null ? null : m.optJSONObject("work");
                if (e == null && w == null) e = "The answer could not be read";
                workDue = System.currentTimeMillis() + (e == null ? EVERY_MS : AFTER_ERROR_MS);
                if (mine != question) return;
                loading = false;
                error = e;
                if (w != null) {
                    w.remove("asOf"); // differs every time; the page is rebuilt only for news
                    String text = w.toString();
                    if (!text.equals(workText)) version++;
                    workText = text;
                    work = w;
                }
                fill();
            }
        });
    }

    private void askItems(final boolean running) {
        final int mine = ++question;
        loading = true;
        app.ask(App.msg("work_read", "sessionId", sessionId, "agentId", agentId), ANSWER_MS, new App.Result() {
            @Override
            public void done(JSONObject m, String e) {
                if (mine != question) return;
                loading = false;
                JSONObject t = m == null ? null : m.optJSONObject("transcript");
                if (e == null && t == null) e = "The answer could not be read";
                itemsError = e;
                itemsDue = System.currentTimeMillis() + (e == null ? AGENT_EVERY_MS : AFTER_ERROR_MS);
                if (t != null) {
                    readWhileRunning = running;
                    String text = t.toString();
                    if (!text.equals(itemsText)) {
                        itemsText = text;
                        version++;
                        itemsShortened = t.optBoolean("truncatedBefore");
                        items = new ArrayList<JSONObject>();
                        JSONArray a = t.optJSONArray("items");
                        for (int i = 0; i < a.length(); i++) {
                            JSONObject it = Model.toViewItem(a.opt(i));
                            if (it != null && !"unknown".equals(it.optString("kind"))) items.add(it);
                        }
                    }
                }
                fill();
            }
        });
    }

    /** "for 4 min", or how long it took and when it ended. */
    private static String when(JSONObject x, long now) {
        long start = x.optLong("startedAt"), end = x.optLong("endedAt", start);
        return "running".equals(x.optString("status")) ? "for " + Work.took(now - start) : Work.took(end - start) + ", " + Ui.ago(end);
    }

    /** Rebuilt only when something on it changed, so a tap is never lost to it. */
    private void fill() {
        long now = System.currentTimeMillis();
        StringBuilder key = new StringBuilder(agentId + "|" + tab + "|" + agentsShown + "|" + commandsShown + "|" + itemsShown + "|" + version + "|" + error
                + "|" + itemsError + "|" + (items == null) + "|" + online() + "|" + app.model.has("work.v1") + "|" + now / 60_000);
        if (work != null) for (String k : new String[] {"agents", "tasks"}) {
            JSONArray a = work.optJSONArray(k);
            for (int i = 0; i < a.length(); i++) if ("running".equals(a.optJSONObject(i).optString("status"))) key.append(when(a.optJSONObject(i), now));
        }
        if (key.toString().equals(shown)) return;
        shown = key.toString();
        final boolean atEnd = agentId != null && (page.getChildCount() < 2 || scroll.getScrollY() + scroll.getHeight() >= page.getHeight() - Ui.dp(getContext(), 48));
        page.removeAllViews();
        fillHead();
        if (agentId != null) fillAgent();
        else fillLists(now);
        // a conversation is read from its end, and stays there while it grows
        if (atEnd && items != null) scroll.post(new Runnable() { @Override public void run() { scroll.scrollTo(0, page.getHeight()); } });
    }

    private void fillHead() {
        Context c = getContext();
        head.removeAllViews();
        LinearLayout r = Ui.row(c);
        Button b = Ui.button(c, "‹ Back", 1, new OnClickListener() {
            @Override public void onClick(View v) { ((MainActivity) getContext()).onBackPressed(); }
        });
        r.addView(b);
        r.addView(Ui.gap(c, 12));
        JSONObject me = me(), s = app.model.session(sessionId);
        String title = agentId == null ? "Sub-agents and tasks" : me != null && !me.optString("title").isEmpty() ? me.optString("title") : agentTitle;
        String sub = agentId == null ? s == null ? "" : s.optString("title")
                : me == null ? "" : me.optString("kind") + (me.has("model") ? " · " + Composer.modelLabel(me.optString("model"), new ArrayList<String[]>()) : "");
        LinearLayout t = Ui.col(c);
        TextView tt = Ui.text(c, title, 20, Ui.TEXT, true);
        tt.setMaxLines(2);
        t.addView(tt);
        if (!sub.isEmpty()) t.addView(Ui.text(c, sub, 13, Ui.TEXT2, false));
        r.addView(t, Ui.weight(1));
        if (me != null) badge(r, me.optString("status"));
        head.addView(r);
        if (agentId != null || work == null) return;
        LinearLayout tabs = Ui.row(c);
        tabs.setPadding(0, Ui.dp(c, 12), 0, 0);
        int planned = work.optJSONArray("tasks").length() + work.optJSONArray("schedules").length(), agents = work.optInt("agentsTotal");
        String[] labels = {"Sub-agents" + (agents > 0 ? " (" + agents + ")" : ""), "Tasks" + (planned > 0 ? " (" + planned + ")" : ""), "Set-up"};
        for (int i = 0; i < labels.length; i++) {
            final int to = i;
            tabs.addView(Ui.button(c, labels[i], i == tab ? 0 : 1, new OnClickListener() {
                @Override
                public void onClick(View v) {
                    tab = to;
                    fill();
                    scroll.scrollTo(0, 0);
                }
            }));
            tabs.addView(Ui.gap(c, 8));
        }
        head.addView(tabs);
    }

    private void badge(LinearLayout r, String status) {
        String label = Work.badge(status);
        if (label == null) return;
        r.addView(Ui.gap(getContext(), 8));
        r.addView(Ui.pill(getContext(), label, label.equals("Live") ? Ui.WHITE : label.equals("Failed") ? Ui.ERROR : Ui.TEXT2,
                label.equals("Live") ? Ui.BLACK : label.equals("Failed") ? Ui.ERROR_BG : Ui.SURFACE2));
    }

    private void say(String text, int color) {
        page.addView(Ui.text(getContext(), text, 14, color, false));
    }

    /** One line of a list: what it is, more about it, and its badge; `l` opens it. */
    private void line(String title, String meta, String status, int depth, OnClickListener l) {
        Context c = getContext();
        LinearLayout r = Ui.row(c);
        int v = Ui.dp(c, 8);
        r.setPadding(Ui.dp(c, 20 * Math.min(depth, 3)), v, 0, v);
        r.setMinimumHeight(Ui.dp(c, 56));
        if (depth > 0) r.addView(Ui.text(c, "└  ", 14, Ui.TEXT3, false));
        LinearLayout t = Ui.col(c);
        TextView tt = Ui.text(c, title, 15, Ui.TEXT, true);
        tt.setMaxLines(3);
        t.addView(tt);
        if (!meta.isEmpty()) {
            TextView mt = Ui.text(c, meta, 13, Ui.TEXT2, false);
            mt.setMaxLines(3);
            t.addView(mt);
        }
        r.addView(t, Ui.weight(1));
        if (status != null) badge(r, status);
        if (l != null) {
            r.addView(Ui.text(c, "  ›", 18, Ui.TEXT3, false));
            r.setOnClickListener(l);
        }
        page.addView(r);
        View rule = new View(c);
        rule.setBackgroundColor(Ui.BORDER);
        page.addView(rule, Ui.lp(LayoutParams.MATCH_PARENT, Math.max(1, Ui.dp(c, 1))));
    }

    private void more(int left, final Runnable show) {
        LinearLayout r = Ui.row(getContext());
        r.setPadding(0, Ui.dp(getContext(), 12), 0, 0);
        r.addView(Ui.button(getContext(), "Show " + Math.min(PAGE, left) + " more", 1, new OnClickListener() {
            @Override public void onClick(View v) { show.run(); fill(); }
        }));
        page.addView(r);
    }

    private void fillLists(long now) {
        JSONObject s = app.model.session(sessionId);
        String pc = app.model.computer(s == null ? null : s.optString("hostId"));
        if (online() && !app.model.has("work.v1")) {
            say("Update CHERNOBYL on " + pc + ". The version there cannot tell this tablet about sub-agents and tasks yet.", Ui.TEXT2);
            return;
        }
        if (error != null) {
            say(error, Ui.ERROR);
            LinearLayout r = Ui.row(getContext());
            r.addView(Ui.button(getContext(), "Try again", 1, new OnClickListener() {
                @Override
                public void onClick(View v) {
                    workDue = 0;
                    error = null;
                    next();
                    fill();
                }
            }));
            page.addView(r);
        }
        if (work == null) {
            if (error == null) say(online() ? "Reading what the session has started." : "Waiting for " + pc + ".", Ui.TEXT2);
        } else if (tab == 0) {
            fillAgents(now);
        } else if (tab == 1) {
            fillTasks(now);
        } else {
            fillSetUp();
        }
    }

    private void fillAgents(long now) {
        JSONArray agents = work.optJSONArray("agents");
        List<Work.Row> rows = Work.agentTree(agents);
        if (rows.isEmpty()) {
            say("No sub-agents", Ui.TEXT);
            say("When this session gives part of its work to another agent, that agent shows here with its own conversation.", Ui.TEXT2);
            return;
        }
        int n = Work.running(agents);
        say((n == 0 ? "No sub-agent is working right now" : n + " sub-agent" + (n == 1 ? "" : "s") + " working") + ". Tap one to read its conversation.", Ui.TEXT2);
        for (int i = 0; i < Math.min(agentsShown, rows.size()); i++) {
            final JSONObject a = rows.get(i).agent;
            final String title = a.optString("title").isEmpty() ? a.optString("kind") : a.optString("title");
            line(title, a.optString("kind") + (a.has("group") ? " · " + a.optString("group") : "") + " · " + when(a, now), a.optString("status"),
                    rows.get(i).depth, new OnClickListener() {
                        @Override public void onClick(View v) { open(a.optString("id"), title); }
                    });
        }
        int older = work.optInt("agentsTotal") - agents.length();
        if (rows.size() > agentsShown) more(rows.size() - agentsShown, new Runnable() { @Override public void run() { agentsShown += PAGE; } });
        else if (older > 0) say(older + " older ones are only on the computer.", Ui.TEXT2);
    }

    private void fillTasks(long now) {
        JSONArray tasks = work.optJSONArray("tasks"), plans = work.optJSONArray("schedules");
        if (tasks.length() + plans.length() == 0) {
            say("Nothing in the background", Ui.TEXT);
            say("Commands that keep running beside the conversation and messages planned for later show here.", Ui.TEXT2);
        }
        if (plans.length() > 0) page.addView(Ui.eyebrow(getContext(), "Planned"));
        for (int i = 0; i < plans.length(); i++) {
            JSONObject p = plans.optJSONObject(i);
            line((p.has("cron") ? Work.cronWords(p.optString("cron")) : "Goes on by itself")
                    + (p.has("nextAt") ? ", in " + Work.took(p.optLong("nextAt") - now) : ""), p.optString("title"), null, 0, null);
        }
        if (tasks.length() > 0) page.addView(Ui.eyebrow(getContext(), "In the background"));
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            line(!t.optString("title").isEmpty() ? t.optString("title") : "monitor".equals(t.optString("kind")) ? "Watches something" : "A command",
                    when(t, now), t.optString("status"), 0, null);
        }
    }

    private void fillSetUp() {
        JSONArray commands = work.optJSONArray("commands"), hooks = work.optJSONArray("hooks");
        page.addView(Ui.eyebrow(getContext(), "Commands"));
        say(commands.length() == 0 ? "Neither you nor this project has added any." : "Tap one to put it in your message.", Ui.TEXT2);
        for (int i = 0; i < Math.min(commandsShown, commands.length()); i++) {
            final String name = commands.optJSONObject(i).optString("name");
            line("/" + name, commands.optJSONObject(i).optString("description"), null, 0, new OnClickListener() {
                @Override
                public void onClick(View v) {
                    String typed = app.typed.get(sessionId);
                    app.typed.put(sessionId, Work.withCommand(typed == null ? "" : typed, name));
                    ((MainActivity) getContext()).openSession(sessionId);
                }
            });
        }
        if (commands.length() > commandsShown)
            more(commands.length() - commandsShown, new Runnable() { @Override public void run() { commandsShown += PAGE; } });
        page.addView(Ui.eyebrow(getContext(), "Hooks"));
        say(hooks.length() == 0 ? "No program runs by itself in this session." : "Small programs that run by themselves at these moments.", Ui.TEXT2);
        for (int i = 0; i < hooks.length(); i++) {
            JSONObject h = hooks.optJSONObject(i);
            String runs = h.optString("runs");
            line(Work.hookWhen(h.optString("event")), (runs.isEmpty() ? "" : runs + " · ")
                    + (h.has("matcher") ? "for " + h.optString("matcher").replace("|", ", ") + " · " : "") + Work.hookFrom(h.optString("from")), null, 0, null);
        }
    }

    /* ---------------- one sub-agent's conversation, to read ---------------- */

    private void fillAgent() {
        Context c = getContext();
        JSONObject s = app.model.session(sessionId);
        if (itemsError != null) {
            say("This conversation did not open: " + itemsError, Ui.ERROR);
            LinearLayout r = Ui.row(c);
            r.addView(Ui.button(c, "Try again", 1, new OnClickListener() {
                @Override
                public void onClick(View v) {
                    itemsDue = 0;
                    itemsError = null;
                    next();
                    fill();
                }
            }));
            page.addView(r);
        }
        if (items == null) {
            if (itemsError == null) say(online() ? "Loading the conversation…" : "Waiting for " + app.model.computer(s == null ? null : s.optString("hostId")) + "…", Ui.TEXT2);
            return;
        }
        int from = Math.max(0, items.size() - itemsShown);
        if (from > 0) {
            LinearLayout r = Ui.row(c);
            r.setGravity(Gravity.CENTER);
            r.addView(Ui.button(c, "Show what came before", 1, new OnClickListener() {
                @Override
                public void onClick(View v) {
                    final int before = page.getHeight();
                    itemsShown += ITEMS;
                    fill();
                    // what was being read stays where it is
                    scroll.post(new Runnable() { @Override public void run() { scroll.scrollTo(0, page.getHeight() - before); } });
                }
            }));
            page.addView(r);
        } else if (itemsShortened) {
            say("Older messages are only on the computer.", Ui.TEXT2);
        }
        if (items.isEmpty()) say("Nothing written yet.", Ui.TEXT2);
        for (int i = from; i < items.size(); i++) {
            View v = item(items.get(i));
            Ui.addMargin(v, 0, 6, 0, 6);
            page.addView(v);
        }
    }

    private View item(JSONObject it) {
        Context c = getContext();
        String kind = it.optString("kind"), text = Ui.ellipsizeKeep(it.optString("text"), 8000);
        if (kind.equals("text")) return Ui.markdown(c, text);
        if (kind.equals("tool")) {
            JSONObject t = it.optJSONObject("tool");
            String status = t.optString("status");
            return Ui.text(c, ConversationView.toolGlyph(status) + "  " + t.optString("name") + "  " + Ui.ellipsize(t.optString("title"), 160), 13,
                    status.equals("failed") || status.equals("denied") ? Ui.ERROR : Ui.TEXT2, false);
        }
        if (kind.equals("plan")) {
            JSONArray steps = it.optJSONArray("steps");
            StringBuilder b = new StringBuilder("Plan");
            for (int i = 0; i < steps.length(); i++) if (steps.optJSONObject(i) != null) b.append("\n· ").append(steps.optJSONObject(i).optString("text"));
            return Ui.text(c, b, 14, Ui.TEXT, false);
        }
        if (kind.equals("thinking")) return Ui.text(c, "Thinking · " + Ui.ellipsize(text, 90), 13, Ui.TEXT2, false);
        TextView t = Ui.text(c, text, kind.equals("user") ? 15 : 13, kind.equals("user") ? Ui.TEXT : Ui.TEXT2, false);
        if (kind.equals("user")) {
            int p = Ui.dp(c, 12);
            t.setBackgroundDrawable(Ui.box(Ui.SURFACE2, 0, 16, c));
            t.setPadding(p, p, p, p);
        }
        return t;
    }
}
