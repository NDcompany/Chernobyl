/**
 * Expo config plugin (security review M4 / M8), applied at prebuild:
 *  - the whole app window drops touches while another window covers it
 *    (tapjacking: an overlay hiding the Approve button), via the decor view;
 *  - no system scrim behind the navigation buttons;
 *  - MainActivity gets an empty taskAffinity, so another app's task cannot be
 *    stacked into ours.
 *  - text is as wide as React Native measured it: from Android 15 on a TextView
 *    also counts the ink outside the letters, wraps, and loses the last word.
 */
const { withAndroidManifest, withAndroidStyles, withMainActivity, AndroidConfig } = require('expo/config-plugins');

const LINES = [
  'window.decorView.filterTouchesWhenObscured = true',
  // the app draws behind the buttons itself; Android's own scrim stayed white in the dark theme
  'if (android.os.Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false',
];

/** Inserts the lines right after MainActivity's `super.onCreate(...)`; idempotent. */
function patchMainActivity(src) {
  if (src.includes(LINES[0]) && src.includes(LINES[1])) return src;
  if (src.includes(LINES[0])) return src.replace(LINES[0], LINES.join('\n    ')); // an android/ folder from an older build
  const re = /^([ \t]*)super\.onCreate\([^)]*\)[ \t]*$/m;
  if (!re.test(src)) throw new Error('withAndroidHardening: no super.onCreate(...) in MainActivity');
  return src.replace(re, (m, indent) => [m, ...LINES.map((l) => indent + l)].join('\n'));
}

/** Our text style, used by every TextView in the app; idempotent. */
function patchStyles(xml) {
  const styles = (xml.resources.style ??= []);
  const app = styles.find((s) => s.$.name === 'AppTheme');
  if (!app) throw new Error('withAndroidHardening: no AppTheme in styles.xml');
  app.item = (app.item ?? []).filter((i) => i.$.name !== 'android:textViewStyle');
  app.item.push({ $: { name: 'android:textViewStyle' }, _: '@style/AppText' });
  xml.resources.style = styles.filter((s) => s.$.name !== 'AppText');
  xml.resources.style.push({
    $: { name: 'AppText', parent: 'android:Widget.TextView' },
    item: [{ $: { name: 'android:useBoundsForWidth', 'tools:targetApi': '35' }, _: 'false' }],
  });
  return xml;
}

const withAndroidHardening = (config) => {
  config = withAndroidStyles(config, (c) => {
    c.modResults = patchStyles(c.modResults);
    return c;
  });
  config = withMainActivity(config, (c) => {
    if (c.modResults.language !== 'kt') {
      throw new Error('withAndroidHardening: MainActivity is not Kotlin');
    }
    c.modResults.contents = patchMainActivity(c.modResults.contents);
    return c;
  });
  return withAndroidManifest(config, (c) => {
    AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults).$['android:taskAffinity'] = '';
    return c;
  });
};

module.exports = withAndroidHardening;
module.exports.patchMainActivity = patchMainActivity;
module.exports.patchStyles = patchStyles;
