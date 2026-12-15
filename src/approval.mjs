import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { buildBody } from '../public/payload.mjs';
import { PublicError } from './auth.mjs';

const stale = () => new PublicError(409, 'This plan has changed or expired. Reload and review it again.');
const invalid = () => new PublicError(400, 'Review the current exercises and confirm the exact preview.');

export function saveDraft(session, data, plan, now) {
  if (!session?.tokens) throw new PublicError(401, 'Reconnect Hevy to continue.');
  const id = randomUUID();
  const { mode, analysis, balance, previous, lifts } = data;
  session.draft = {
    id,
    until: now() + 15 * 60_000,
    data: { mode, analysis, balance, previous, lifts },
    plan,
  };
  return id;
}
export function getDraft(session, id, now) {
  if (!session?.tokens) throw new PublicError(401, 'Reconnect Hevy to continue.');
  const d = session.draft;
  if (!d || d.id !== id || d.until <= now()) throw stale();
  return d;
}
export async function confirm(session, input, now, api) {
  const d = getDraft(session, input.draftId, now);
  const { lifts, payload } = input;
  if (input.confirm !== true || !Array.isArray(lifts) || !lifts.length) throw invalid();
  const selected = d.plan.filter((item) => lifts.includes(item.lift));
  if (
    !isDeepStrictEqual(
      lifts,
      selected.map((item) => item.lift)
    )
  )
    throw invalid();
  const body = buildBody(selected);
  if (!isDeepStrictEqual(payload, body)) throw invalid();
  // Claim synchronously. A per-session digest also covers multiple tabs and page reloads.
  const key = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  if (d.claimed) throw stale();
  if (session.submissions.has(key)) {
    throw new PublicError(409, 'This routine was already submitted. Check Hevy before creating another.');
  }
  d.claimed = true;
  session.submissions.set(key, now());
  try {
    await api.write(session, body);
  } catch (error) {
    // Known rejections can be corrected and reviewed in a new draft. Keep uncertain writes locked.
    if ([400, 401, 403, 404, 422, 429].includes(error.status)) session.submissions.delete(key);
    throw error;
  }
  return { created: true, count: selected.length };
}
