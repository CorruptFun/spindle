/** A new id for a clip, track, take or song. Unique on this device, which is all that is asked of it. */
export function newId(): string {
  // randomUUID is missing on pages opened over plain http, such as a tablet trying the dev server.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const part = () => Math.random().toString(36).slice(2, 12);
  return `${Date.now().toString(36)}-${part()}${part()}`;
}
