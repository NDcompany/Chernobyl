/**
 * What the confirm step warns about (pure; unit-tested). A `chernobyl://connect-host` link can
 * come from any app or web page, so the step says where the code came from; `again` is the name
 * of a computer that is paired already.
 */
export function pairingNotices(again: string | null, fromLink: boolean): string[] {
  const notices: string[] = [];
  if (again) notices.push(`${again} is connected already. This gives it a new key`);
  if (fromLink) {
    notices.push('Opened from another app or link. Only continue if you started this yourself');
  }
  return notices;
}
