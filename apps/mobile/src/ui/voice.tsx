/**
 * The microphone beside a message box. The phone's own speech service turns
 * speech into text; the words appear in the box, the person reads them and
 * sends them. Nothing is sent by voice alone, and no sound is kept.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { colors, themed } from '@/theme/tokens';
import { useAppStore } from '@/store/appStore';
import { ConfirmModal } from '@/ui/surface';
import { Icon } from '@/ui/icons';
import { joinSpeech, localSpeech, speechProblem } from '@/utils/speech';

/** Android 13 and up can keep listening through a pause; before that it stops at the first one. */
const KEEPS_LISTENING = Platform.OS !== 'android' || Number(Platform.Version) >= 33;

/** The person's own language: en-IN hears an Indian accent better than en-US. */
const language = () => Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';

export interface MicButtonProps {
  /** what is in the box; speech is added after it */
  text: string;
  onText: (text: string) => void;
  disabled?: boolean;
}

export function MicButton({ text, onText, disabled = false }: MicButtonProps) {
  const [listening, setListening] = useState(false);
  const [ask, setAsk] = useState(false);
  const [level] = useState(() => new Animated.Value(0));
  // the module's events reach every microphone on the screen stack: only the one that started listens
  const mine = useRef(false);
  const before = useRef('');
  const wrote = useRef('');
  const agreed = useAppStore((s) => s.settings.voiceAgreed);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const put = (next: string) => {
    wrote.current = next;
    onText(next);
  };

  useSpeechRecognitionEvent('result', (e) => {
    if (!mine.current) return;
    const next = joinSpeech(before.current, e.results[0]?.transcript ?? '');
    if (e.isFinal) before.current = next;
    put(next);
  });
  useSpeechRecognitionEvent('volumechange', (e) => {
    if (mine.current) level.setValue(Math.max(0, Math.min(1, e.value / 8)));
  });
  useSpeechRecognitionEvent('error', (e) => {
    if (!mine.current) return;
    const problem = speechProblem(e.error);
    if (problem) useAppStore.getState().addToast(problem, 'error', { icon: 'mic' });
  });
  useSpeechRecognitionEvent('end', () => {
    if (!mine.current) return;
    mine.current = false;
    setListening(false);
    level.setValue(0);
  });

  // typed, sent or cleared meanwhile: what was heard so far must not come back
  useEffect(() => {
    if (mine.current && text !== wrote.current) ExpoSpeechRecognitionModule.abort();
  }, [text]);
  useEffect(
    () => () => {
      if (mine.current) ExpoSpeechRecognitionModule.abort();
      mine.current = false;
    },
    [],
  );

  const start = useCallback(async () => {
    const tell = useAppStore.getState().addToast;
    try {
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        tell('This phone has no speech recognition', 'error', { detail: 'Install or turn on the Google app’s voice typing.', icon: 'mic' });
        return;
      }
      const allowed = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!allowed.granted) {
        tell('CHERNOBYL may not use the microphone', 'error', {
          detail: 'Allow it in the phone’s settings to speak a message.',
          icon: 'mic',
          action: { label: 'Settings', run: () => void Linking.openSettings() },
        });
        return;
      }
      const lang = language();
      const installed = await ExpoSpeechRecognitionModule.getSupportedLocales({})
        .then((l) => l.installedLocales)
        .catch(() => []);
      mine.current = true;
      before.current = text;
      wrote.current = text;
      ExpoSpeechRecognitionModule.start({
        lang,
        interimResults: true,
        maxAlternatives: 1,
        continuous: KEEPS_LISTENING,
        addsPunctuation: true,
        // the voice stays on the phone wherever its language is installed
        requiresOnDeviceRecognition: localSpeech(installed, lang),
        volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
      });
      setListening(true);
    } catch {
      mine.current = false;
      setListening(false);
      tell('The microphone did not start', 'error', { icon: 'mic' });
    }
  }, [text]);

  const press = () => {
    if (listening) ExpoSpeechRecognitionModule.stop();
    else if (agreed) void start();
    else setAsk(true);
  };

  return (
    <>
      <Pressable
        onPress={press}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={listening ? 'Stop listening' : 'Speak your message'}
        accessibilityState={{ disabled, selected: listening }}
        style={({ pressed }) => [styles.mic, disabled && styles.dimmed, pressed && styles.pressed]}
      >
        {listening ? (
          <Animated.View
            style={[
              styles.ring,
              { transform: [{ scale: level.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.15] }) }] },
            ]}
          />
        ) : null}
        <View style={listening ? styles.on : undefined}>
          <Icon name={listening ? 'stop' : 'mic'} size={listening ? 18 : 20} color={listening ? colors.white : colors.text2} />
        </View>
      </Pressable>
      <ConfirmModal
        visible={ask}
        title="Speak instead of typing"
        message="Your phone turns what you say into text in the message box. You read it and send it yourself."
        note="Your phone’s speech service does the listening, usually Google’s. If your language is not installed on the phone, that service may send the sound to its servers. CHERNOBYL keeps no sound."
        confirmLabel="Use my voice"
        cancelLabel="Not now"
        onConfirm={() => {
          setAsk(false);
          updateSettings({ voiceAgreed: true });
          void start();
        }}
        onCancel={() => setAsk(false)}
      />
    </>
  );
}

const styles = themed(() => StyleSheet.create({
  mic: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 44, height: 44, borderRadius: 22, backgroundColor: colors.successBg },
  on: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black,
  },
  pressed: { opacity: 0.7 },
  dimmed: { opacity: 0.4 },
}));
