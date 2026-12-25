/**
 * The profile picture: picked with the phone's own photo picker (which needs
 * no permission), copied into the app's private folder. Only a small copy goes to the
 * paired computer (ADR-029).
 */
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { PROFILE_PICTURE_MAX } from '@chernobyl/protocol';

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

/** Keeps a picture another phone of the person sent; undefined when it could not be saved. */
export function savePicture(base64: string): string | undefined {
  try {
    const file = new File(Paths.document, `me-${Date.now()}.jpg`);
    file.write(base64, { encoding: 'base64' });
    return file.uri;
  } catch {
    return undefined;
  }
}

/** A 192 px JPEG of it in base64, or undefined when that did not work. */
export async function smallPicture(uri: string): Promise<string | undefined> {
  try {
    const image = await ImageManipulator.manipulate(uri).resize({ width: 192, height: 192 }).renderAsync();
    const saved = await image.saveAsync({ base64: true, compress: 0.7, format: SaveFormat.JPEG });
    removePhoto(saved.uri);
    return saved.base64 && saved.base64.length <= PROFILE_PICTURE_MAX ? saved.base64 : undefined;
  } catch {
    return undefined;
  }
}

export function removePhoto(uri?: string): void {
  if (!uri) return;
  try {
    new File(uri).delete();
  } catch {
    // already gone
  }
}
