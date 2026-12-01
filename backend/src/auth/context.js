import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request user context, propagated through the whole async call chain
 * (routes → engine → agents → stores) without threading a uid parameter
 * through every function. Set once by the auth middleware.
 */
export const requestContext = new AsyncLocalStorage();

/**
 * The authenticated user's id for the current request.
 * Outside a request (boot-time indexing) or in demo mode this is 'demo',
 * which maps to the shared local workspace — exactly the pre-auth behavior.
 */
export function currentUid() {
  return requestContext.getStore()?.uid || 'demo';
}

/** Guest (anonymous, time-limited) workspaces are prefixed by the auth middleware. */
export function isGuestUid(uid = currentUid()) {
  return String(uid).startsWith('guest_');
}

/** Filesystem-safe form of the uid (Firebase uids are already [A-Za-z0-9]). */
export function safeUid(uid = currentUid()) {
  return String(uid).replace(/[^\w-]/g, '_').slice(0, 128) || 'demo';
}
