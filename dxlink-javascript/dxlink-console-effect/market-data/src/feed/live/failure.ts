import { Effect } from 'effect'

import { type ReportedError, reportError } from '@dxfeed/dxlink-console-effect-core'

import type { ChannelFailure } from '../../lib/failure'

/** Turn a failure into a `Failed*` message, stamped with the time it was observed at. */
export const reportFailure =
  <Failed>(toMessage: (error: ReportedError) => Failed) =>
  (failure: ChannelFailure): Effect.Effect<Failed> =>
    Effect.map(reportError({ type: 'CONSOLE', message: failure.message }), toMessage)
