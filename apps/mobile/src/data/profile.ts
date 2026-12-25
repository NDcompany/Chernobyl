/**
 * ADR-029: the name, picture and theme chosen on this phone, for CHERNOBYL on
 * the computer. All of it is sent after each connect and after each change, to
 * the computer on screen; another one gets it when it comes on screen.
 */
import { useEffect } from 'react';
import { FEATURE_PROFILE, nextId, type ClientMessage } from '@chernobyl/protocol';
import { smallPicture } from '@/platform/photo';
import { useAppStore } from '@/store/appStore';
import { getTransport } from './transport';

export const useProfileShared = () => useAppStore((s) => s.features.includes(FEATURE_PROFILE));

/** Mounted once, in the root layout. */
export function useShareProfile(): void {
  const offered = useProfileShared();
  const connected = useAppStore((s) => s.connection === 'connected');
  const epoch = useAppStore((s) => `${s.transportEpoch}:${s.shown}`);
  const { name, photo } = useAppStore((s) => s.user);
  const theme = useAppStore((s) => s.settings.theme);
  useEffect(() => {
    if (!offered || !connected) return;
    let gone = false;
    // a second after the last letter of the name, not once per letter
    const timer = setTimeout(async () => {
      const picture = photo ? await smallPicture(photo) : undefined;
      if (gone) return;
      const msg: ClientMessage = {
        type: 'profile_set',
        commandId: nextId('me'),
        name: name.trim(),
        theme,
        ...(picture ? { picture } : {}),
      };
      // nothing to tell the person: the next connect sends it again
      getTransport()
        .send(msg)
        .catch(() => undefined);
    }, 1000);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [offered, connected, epoch, name, photo, theme]);
}
