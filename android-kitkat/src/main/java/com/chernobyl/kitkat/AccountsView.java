package com.chernobyl.kitkat;

import android.content.Context;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * ADR-027 Accounts and limits: who each agent on the computer is signed in as
 * and how much of its limits is left, asked for while this page shows. The
 * answer is personal: it stays in the Model, in memory only.
 */
final class AccountsView extends ScrollView implements App.Change {
    /** Each program is asked in turn on the computer, up to about 20 s in all. */
    private static final long ANSWER_MS = 45_000, FRESH_MS = 2 * 60_000;
    private final App app = App.app;
    private final LinearLayout page;
    private boolean loading;
    private String error, shown;
    /** ADR-034: the sign-in on its way to being used. */
    private String switching;

    AccountsView(Context c) {
        super(c);
        page = Ui.col(c);
        int p = Ui.dp(c, 24);
        page.setPadding(p, p, p, p);
        addView(page);
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        app.watch(this);
        changed();
    }

    @Override
    protected void onDetachedFromWindow() {
        app.unwatch(this);
        super.onDetachedFromWindow();
    }

    private void load(boolean refresh) {
        ask(App.msg("accounts_read", "refresh", refresh ? Boolean.TRUE : null));
    }

    private void ask(JSONObject question) {
        loading = true;
        error = null;
        app.ask(question, ANSWER_MS, new App.Result() {
            @Override
            public void done(JSONObject reply, String e) {
                loading = false;
                switching = null;
                error = e;
                if (reply != null) {
                    app.model.accounts = Model.accounts(reply);
                    app.model.accountsAt = System.currentTimeMillis();
                }
                app.changed();
            }
        });
    }

    /** Rebuilt only when something on it changed: the model also changes for every word an agent writes. */
    @Override
    public void changed() {
        Model m = app.model;
        long now = System.currentTimeMillis();
        boolean online = app.connected() && m.synced;
        if (!online) error = null; // asked again by itself once the computer is back
        if (online && m.has("accounts.v1") && !loading && error == null && (m.accounts == null || now - m.accountsAt > FRESH_MS)) load(false);
        String key = online + "|" + loading + "|" + error + "|" + m.accountsAt + "|" + m.agents.size() + "|" + now / 60_000;
        if (key.equals(shown)) return;
        shown = key;
        fill(m, now, online);
    }

    private void fill(Model m, long now, boolean online) {
        final Context c = getContext();
        String pc = m.computer(null);
        page.removeAllViews();
        page.addView(Ui.text(c, "Accounts and limits", 28, Ui.TEXT, true));
        if (online && !m.has("accounts.v1")) {
            page.addView(Ui.text(c, "Update CHERNOBYL on " + pc + ". The version there cannot tell this tablet about accounts yet.", 14, Ui.TEXT2, false));
            return;
        }
        if (error != null) page.addView(Ui.text(c, error, 14, Ui.ERROR, false));
        if (m.accounts == null && error == null) {
            page.addView(Ui.text(c, online ? "Asking each agent. This takes a few seconds." : "Waiting for " + pc + ".", 14, Ui.TEXT2, false));
            return;
        }
        long asOf = 0;
        for (JSONObject agent : m.agents) {
            JSONObject a = null;
            if (m.accounts != null) for (JSONObject x : m.accounts) if (x.optString("agentId").equals(agent.optString("id"))) a = x;
            if (a != null) asOf = Math.max(asOf, a.optLong("asOf"));
            LinearLayout card = Ui.card(c, false);
            LinearLayout head = Ui.row(c);
            head.addView(new Ui.Mark(c, agent.optString("kind"), 24));
            head.addView(Ui.gap(c, 10));
            LinearLayout t = Ui.col(c);
            t.addView(Ui.text(c, agent.optString("name"), 16, Ui.TEXT, true));
            if (a != null && a.has("plan")) t.addView(Ui.text(c, a.optString("plan"), 13, Ui.TEXT2, false));
            head.addView(t, Ui.weight(1));
            card.addView(head);
            JSONArray limits = a == null ? new JSONArray() : a.optJSONArray("limits");
            boolean who = false;
            for (String k : new String[] {"email", "organization"}) if (a != null && a.has(k)) {
                who = true;
                card.addView(Ui.text(c, a.optString(k), 14, Ui.TEXT2, false));
            }
            for (int i = 0; i < limits.length(); i++) limit(card, limits.optJSONObject(i), now);
            if (a != null && a.has("error")) card.addView(Ui.text(c, a.optString("error"), 14, Ui.TEXT2, false));
            else if (!who && limits.length() == 0 && m.accounts != null) card.addView(Ui.text(c, "opencode".equals(agent.optString("kind"))
                    ? "OpenCode uses your own keys and models, so there is no account or limit to show." : "It did not say who it is signed in as.", 14, Ui.TEXT2, false));
            if (a != null && a.has("signIns")) signIns(card, agent.optString("id"), a.optJSONArray("signIns"), pc, online);
            Ui.addMargin(card, 0, 12, 0, 0);
            page.addView(card);
        }
        LinearLayout actions = Ui.row(c);
        actions.setPadding(0, Ui.dp(c, 16), 0, Ui.dp(c, 8));
        android.widget.Button again = Ui.button(c, loading ? "Asking…" : "Check again", 1, new OnClickListener() {
            @Override
            public void onClick(android.view.View v) {
                load(true);
                changed();
            }
        });
        again.setEnabled(online && !loading);
        again.setAlpha(online && !loading ? 1f : 0.4f);
        actions.addView(again);
        page.addView(actions);
        page.addView(Ui.text(c, (asOf > 0 ? "Checked " + Ui.ago(asOf) + ". " : "") + Ui.capital(pc)
                + " asks each agent and sends the answer straight to this tablet.", 12, Ui.TEXT2, false));
    }

    /** ADR-034: the accounts saved on the computer; a tap makes one the account in use. */
    private void signIns(LinearLayout card, final String agent, JSONArray all, String pc, boolean online) {
        Context c = getContext();
        card.addView(Ui.gap(c, 12));
        for (int i = 0; i < all.length(); i++) {
            final String id = all.optJSONObject(i).optString("id");
            final boolean on = all.optJSONObject(i).optBoolean("active");
            android.view.View row = Ui.choiceRow(c, all.optJSONObject(i).optString("name"), id.equals(switching) ? "Changing the account…" : on ? "In use" : null, on, new OnClickListener() {
                @Override
                public void onClick(android.view.View v) {
                    if (on || loading) return;
                    switching = id;
                    ask(App.msg("sign_in_switch", "agentId", agent, "signInId", id));
                    changed();
                }
            });
            row.setEnabled(online && !loading);
            card.addView(row);
        }
        card.addView(Ui.text(c, all.length() > 1 ? "Tap an account to use it on " + pc + " from now on."
                : "More than one account? Add it in CHERNOBYL on " + pc + ", under Settings. Then you can switch here.", 12, Ui.TEXT2, false));
    }

    private void limit(LinearLayout card, JSONObject l, long now) {
        Context c = getContext();
        int left = Composer.percentLeft(l.optDouble("usedPercent"));
        // little left is a warning, almost nothing an error
        int tone = left <= 5 ? Ui.ERROR : left <= 20 ? Ui.WARNING : Ui.TEXT;
        LinearLayout line = Ui.row(c);
        line.setPadding(0, Ui.dp(c, 10), 0, 0);
        line.addView(Ui.text(c, l.optString("label"), 14, Ui.TEXT, false), Ui.weight(1));
        line.addView(Ui.text(c, left == 0 ? "Used up" : left + "% left", 14, tone, true));
        card.addView(line);
        card.addView(Ui.bar(c, left, tone));
        String again = Composer.resetText(l, now);
        if (!again.isEmpty() && left < 100) card.addView(Ui.text(c, again, 12, Ui.TEXT2, false));
    }
}
