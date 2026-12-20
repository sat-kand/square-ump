// Feature flags. Most are switched on per association (association_flags over feature_flags.enabled_by_default);
// an app-wide flag has one switch for the whole app, feature_flags.enabled_by_default, and ignores any
// per-association setting. The platform owner flips it with:
//   update feature_flags set enabled_by_default = true where key = 'meetings';   (false to switch it off)
// 'playhq' is per association and off for all until PlayHQ lets associations have an API key: with it off nothing in the
// app connects to or syncs from PlayHQ for that association (Settings › Fixtures is hidden); it adds fixtures by upload or
// by hand. The platform owner turns it on for one association (platform_set_flag) or for all (enabled_by_default).
export const APP_WIDE = new Set(['meetings']);

// defaults: [{ key, enabled_by_default }], own: one association's [{ key, enabled }] → { key: on }
export const mergeFlags = (defaults, own) => Object.fromEntries([
  ...defaults.map(f => [f.key, !!f.enabled_by_default]),
  ...own.filter(f => !APP_WIDE.has(f.key)).map(f => [f.key, !!f.enabled]),
]);
