/**
 * The profile picture: picked with the phone's own photo picker (which needs
 * no permission), copied into the app's private folder. It is never sent.
 */
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';

/** The new picture's address, or undefined when the person backed out. */
export async function pickPhoto(old?: string): Promise<string | undefined> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.5,
  });
  const picked = res.assets?.[0]?.uri;
  if (res.canceled || !picked) return undefined;
  // a new name each time: the image cache is keyed by address
  const file = new File(Paths.document, `me-${Date.now()}.jpg`);
  await new File(picked).copy(file);
  removePhoto(old);
  return file.uri;
}

export function removePhoto(uri?: string): void {
  if (!uri) return;
  try {
    new File(uri).delete();
  } catch {
    // already gone
  }
}
