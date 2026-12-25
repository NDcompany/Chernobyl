import { Linking } from 'react-native';

/** Agent links and sign-in pages open in the phone browser: http(s) only, after the UI's own confirm (T3). */
export function openExternal(url: string): void {
  if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => undefined);
}
