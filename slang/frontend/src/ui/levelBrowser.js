// buildLevelSelect() refreshes the level browser modal when it happens to be
// open (e.g. after saving/publishing/removing a level). The browser's actual
// render lives in main.js — its owner registers a refresh callback here via
// registerBrowserRefresh() so game/net modules can request a refresh without
// importing back from the entry module.
let refresh = () => {};

export function registerBrowserRefresh(fn){ refresh = fn; }

export function buildLevelSelect(){ refresh(); }
