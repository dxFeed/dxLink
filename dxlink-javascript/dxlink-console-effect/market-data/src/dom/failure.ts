import type { Effect } from 'effect'

import { type ReportedError, reportError } from '@dxfeed/dxlink-console-effect-core'

import type { ChannelFailure } from '../lib/failure'

/**
 * A failure of the console's own making — one the server did not report — stamped with the
 * time it is observed at.
 */
export const reportFailure = (failure: ChannelFailure): Effect.Effect<ReportedError> =>
  reportError({ type: 'UNKNOWN', message: failure.message })
