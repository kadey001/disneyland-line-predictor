import { WaitTimesClient } from '@line-magic/shared';
import { WAIT_TIMES_API_URL } from './config';

// Single shared client instance for the app. Null when the API base URL isn't
// configured (the UI surfaces a setup message in that case).
export const client = WAIT_TIMES_API_URL
  ? new WaitTimesClient({ baseUrl: WAIT_TIMES_API_URL })
  : null;
