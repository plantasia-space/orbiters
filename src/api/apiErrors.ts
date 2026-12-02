/**
 * @file src/api/apiErrors.ts
 * @description How a failed API write becomes an error, in one place.
 *
 * Every service that writes on the viewer's behalf answered a failure the same way, in its own
 * copy: put the log-in prompt up, throw the caller's own
 * message — and for anything that is not an auth failure, prefer the server's `message` over the
 * status. Two copies of that is two places for the auth side effect to drift, so it lives here.
 */
import { ensureLoginPrompt, getLoginHref } from '../ui/loginPrompt';

/**
 * Throws for a write response that came back `!ok`.
 *
 * A 401/403 is "we cannot tell who you are": the log-in prompt goes up (unless the caller is handling that itself) and `authErrorMessage` is what
 * the caller sees. Any other status throws the server's own `message` when it sent one, else
 * `authErrorMessage` with the status appended.
 *
 * @param {Response} response A response with `ok === false`.
 * @param {string} authErrorMessage What the caller should see when the server will not say more.
 */
export async function raiseWriteFailure(
  response: Response,
  authErrorMessage: string,
  { promptOnAuthError = true }: { promptOnAuthError?: boolean } = {},
): Promise<never> {
  if (response.status === 401 || response.status === 403) {
    if (promptOnAuthError) {
      ensureLoginPrompt({ href: getLoginHref(), text: 'Log in' });
    }
    throw new Error(authErrorMessage);
  }

  let message = `${authErrorMessage} (status ${response.status})`;
  try {
    const data = await response.json();
    if (data?.message) {
      message = data.message;
    }
  } catch {
    // A non-JSON error body is still an error; the status is the part that matters.
  }
  throw new Error(message);
}
