// Feature flags: switched on per association (association_flags over feature_flags.enabled_by_default).
// 'playhq' is off for all until PlayHQ lets associations have an API key: with it off nothing in the
// app connects to or syncs from PlayHQ for that association (Settings › Fixtures is hidden); it adds fixtures by upload or
// by hand. The platform owner turns it on for one association (platform_set_flag) or for all (enabled_by_default).

// defaults: [{ key, enabled_by_default }], own: one association's [{ key, enabled }] → { key: on }
export const mergeFlags = (defaults, own) => Object.fromEntries([
  ...defaults.map(f => [f.key, !!f.enabled_by_default]),
  ...own.map(f => [f.key, !!f.enabled]),
]);
