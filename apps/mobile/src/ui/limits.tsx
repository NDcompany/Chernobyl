/** How much of an agent's limit is left (ADR-027): a bar that empties. */
import { StyleSheet, View } from 'react-native';
import type { Agent, AgentAccount } from '@chernobyl/protocol';
import { colors, spacing, themed } from '@/theme/tokens';
import { ProgressBar, Text } from '@/ui/primitives';
import { AgentMark } from '@/ui/agentMark';
import { limitTone, percentLeft, resetText, tightest, type Limit } from '@/utils/accounts';

export function LimitRow({ limit, now }: { limit: Limit; now: number }) {
  const left = percentLeft(limit);
  const tone = limitTone(left);
  const again = resetText(limit.resetsAt, now);
  return (
    <View style={styles.limit}>
      <View style={styles.line}>
        <Text variant="sm" style={styles.flex}>
          {limit.label}
        </Text>
        <Text variant="smStrong" color={tone === 'neutral' ? colors.text : colors[tone]}>
          {left === 0 ? 'Used up' : `${left}% left`}
        </Text>
      </View>
      <ProgressBar value={left} tone={tone === 'neutral' ? 'dark' : tone} label={`${limit.label}, left`} />
      {again && left < 100 ? (
        <Text variant="xs" color={colors.text2}>
          {again}
        </Text>
      ) : null}
    </View>
  );
}

/** One line per agent for Home: the limit that stops the work first. */
export function LimitGlance({ agents, accounts, now }: { agents: Agent[]; accounts: AgentAccount[]; now: number }) {
  return (
    <View style={{ gap: spacing.md }}>
      {accounts.map((a) => {
        const limit = tightest(a.limits);
        const agent = agents.find((x) => x.id === a.agentId);
        if (!limit || !agent) return null;
        const left = percentLeft(limit);
        const tone = limitTone(left);
        return (
          <View key={a.agentId} style={styles.limit}>
            <View style={styles.line}>
              <AgentMark kind={agent.kind} size={18} />
              <Text variant="smStrong" style={styles.flex} numberOfLines={1}>
                {agent.name}
              </Text>
              <Text variant="sm" color={tone === 'neutral' ? colors.text2 : colors[tone]}>
                {left === 0 ? 'Used up' : `${left}% left`}
              </Text>
            </View>
            <ProgressBar value={left} tone={tone === 'neutral' ? 'dark' : tone} label={`${agent.name}, ${limit.label}, left`} />
            <Text variant="xs" color={colors.text2}>
              {[limit.label, resetText(limit.resetsAt, now)].filter(Boolean).join(' · ')}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  limit: { gap: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
}));
