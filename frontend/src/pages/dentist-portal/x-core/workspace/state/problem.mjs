import { t } from '../strings.id.mjs';

/** Why something from the server did not come, in words a reader can act on. */
export function causeOf(error) {
  const status = error?.response?.status ?? error?.status;
  if (status === 401) return t.problem.signedOut;
  if (status === 403) return t.problem.refused;
  if (status === 404) return t.problem.gone;
  return status ? t.problem.server(status) : t.problem.offline;
}
