/**
 * Expo config plugin (security review M4 / M8), applied at prebuild:
 *  - the whole app window drops touches while another window covers it
 *    (tapjacking: an overlay hiding the Approve button), via the decor view;
 *  - no system scrim behind the navigation buttons;
 *  - MainActivity gets an empty taskAffinity, so another app's task cannot be
 *    stacked into ours.
 */
const { withAndroidManifest, withMainActivity, AndroidConfig } = require('expo/config-plugins');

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

const withAndroidHardening = (config) => {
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
