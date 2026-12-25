const TRUSTED_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
]);

const TRUSTED_PUSH_SUFFIXES = [
  ".notify.windows.com",
  ".push.services.mozilla.com",
];

export function isAllowedParentPushEndpoint(endpoint: URL): boolean {
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      (endpoint.port !== "" && endpoint.port !== "443") || endpoint.hash) return false;
  const host = endpoint.hostname.toLowerCase();
  if (TRUSTED_PUSH_HOSTS.has(host)) return true;
  return TRUSTED_PUSH_SUFFIXES.some((suffix) =>
    host.endsWith(suffix) && host.length > suffix.length
  );
}
