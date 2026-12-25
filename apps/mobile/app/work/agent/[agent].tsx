/** One sub-agent's own conversation (ADR-028), to read; it takes no messages. */
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { colors, spacing, themed } from '@/theme/tokens';
import { useScheme } from '@/theme/scheme';
import { useAppStore } from '@/store/appStore';
import { useTheComputer } from '@/data/computer';
import { agentById, sessionById } from '@/data/selectors';
import { useSnapshot } from '@/data/state';
import { useAgentTranscript, useSessionWork } from '@/data/work';
import { openExternal } from '@/platform/openExternal';
import { modelLabel } from '@/utils/composer';
import { workBadge } from '@/utils/work';
import { Badge, Button, Text } from '@/ui/primitives';
import { PageHeader, Screen } from '@/ui/surface';
import { TranscriptList } from '@/ui/transcript';

const never = () => undefined;

export default function SubAgentScreen() {
  useScheme();
  const authed = useAppStore((s) => s.authed);
  const connected = useAppStore((s) => s.connection === 'connected');
  const params = useLocalSearchParams<{ agent: string; session: string; title?: string }>();
  const snapshot = useSnapshot();
  const session = sessionById(snapshot, String(params.session));
  const pc = useTheComputer(session?.hostId);
  const work = useSessionWork(String(params.session), 5000);
  const me = work.data?.agents.find((a) => a.id === params.agent);
  const { data, loading, error, refresh } = useAgentTranscript(
    String(params.session),
    String(params.agent),
    me?.status === 'running',
  );
  if (!authed) return <Redirect href="/sign-in" />;

  return (
    <Screen
      scroll={false}
      header={
        <PageHeader
          title={me?.title || params.title || 'Sub-agent'}
          subtitle={[me?.kind, me?.model && modelLabel(me.model, [])].filter(Boolean).join(' · ') || undefined}
          right={me ? <Badge {...workBadge(me.status)} /> : undefined}
        />
      }
    >
      {data ? (
        <TranscriptList
          items={data.items}
          // a sub-agent's file has no end mark of its own: only its status says whether it works
          turns={me?.status === 'running' ? data.turns : data.turns.filter((t) => t.status !== 'running')}
          permissions={[]}
          onDecide={never}
          onOpenLink={openExternal}
          agentKind={agentById(snapshot, session?.agentId ?? '')?.kind}
          agentName={me?.kind ?? 'Sub-agent'}
          truncatedBefore={data.truncatedBefore}
        />
      ) : (
        <View style={styles.waiting}>
          {error ? (
            <>
              <Text variant="sm" color={colors.error} center accessibilityRole="alert">
                This conversation did not open: {error}
              </Text>
              <Button label="Try again" icon="refresh" variant="secondary" loading={loading} onPress={refresh} />
            </>
          ) : (
            <>
              <ActivityIndicator color={colors.black} />
              <Text variant="sm" color={colors.text2} center>
                {connected ? 'Loading the conversation…' : `Waiting for ${pc}…`}
              </Text>
            </>
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
}));
