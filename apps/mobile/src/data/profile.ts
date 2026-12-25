/**
 * What this phone says about the person and about itself, to every paired
 * computer: ADR-029, the name, picture and theme, and ADR-032, what the phone
 * is called. All of it after each connect and after each change. The name and
 * picture come back when another phone of theirs has newer ones.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import {
  FEATURE_DEVICES,
  FEATURE_PROFILE,
  FEATURE_PROFILE_SYNC,
  isDeviceName,
  nextId,
  type ClientMessage,
  type ServerMessage,
} from '@chernobyl/protocol';
import { removePhoto, savePicture, smallPicture } from '@/platform/photo';
import { useAppStore } from '@/store/appStore';
import { deviceName } from '@/utils/format';
import { allLinks, type Link } from './links';

export const useProfileShared = () => useAppStore((s) => s.features.includes(FEATURE_PROFILE));

/** The phone's maker and model, "Samsung SM-T531": its name until the person gives it one. */
export function phoneModel(): string {
  const c = Platform.constants as { Manufacturer?: string; Model?: string };
  return deviceName(c.Manufacturer, c.Model) || (Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone') : 'Phone');
}

/** Tells one computer; nothing to tell the person: the next connect sends it again. */
export async function introduce(link: Link): Promise<void> {
  const has = (feature: string) => link.features.includes(feature);
  const send = (msg: ClientMessage) => void link.transport.send(msg).catch(() => undefined);
  const { user, settings, deviceName: chosen } = useAppStore.getState();
  if (has(FEATURE_DEVICES)) {
    const own = chosen.replace(/\s+/g, ' ').trim();
    send({ type: 'device_set', commandId: nextId('me'), name: isDeviceName(own) ? own : phoneModel() });
  }
  if (!has(FEATURE_PROFILE)) return;
  const name = user.name.trim();
  // a companion before 0.5 would take an empty name for "forget it"
  if (!has(FEATURE_PROFILE_SYNC) && !name && !user.photo) return;
  const picture = user.photo ? await smallPicture(user.photo) : undefined;
  // it did not work this time, which is not the same as having no picture
  if (user.photo && !picture) return;
  send({
    type: 'profile_set',
    commandId: nextId('me'),
    name,
    theme: settings.theme,
    at: user.at ?? 0,
    ...(picture ? { picture } : {}),
  });
}

/** Another phone of theirs has a newer name or picture. The change then goes to the other computers. */
export function takeProfile(msg: Extract<ServerMessage, { type: 'profile' }>): void {
  const { user } = useAppStore.getState();
  const nothingHere = !user.name && !user.photo && user.at === undefined;
  if (msg.at <= (user.at ?? 0) && !nothingHere) return;
  const photo = msg.picture ? savePicture(msg.picture) : undefined;
  if (msg.picture && !photo) return; // the next connect brings it again
  removePhoto(user.photo);
  useAppStore.setState({ user: { name: msg.name, photo, at: msg.at } });
}

/** Mounted once, in the root layout: a change goes to every connected computer. */
export function useShareProfile(): void {
  const user = useAppStore((s) => s.user);
  const theme = useAppStore((s) => s.settings.theme);
  const chosen = useAppStore((s) => s.deviceName);
  useEffect(() => {
    // a second after the last letter of the name, not once per letter
    const timer = setTimeout(() => {
      for (const link of allLinks()) if (link.transport.status() === 'connected') void introduce(link);
    }, 1000);
    return () => clearTimeout(timer);
  }, [user, theme, chosen]);
}
