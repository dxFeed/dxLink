import type { Html } from '@effect/ui/html'
import { Popover } from '@effect/ui-kit'
import { Array } from 'effect'

import { MAX_ERRORS, type TimestampedError } from '../domain/error'
import {
  Button,
  type ButtonSize,
  DIVIDER_CLASS,
  FLOATING_PANEL_CLASS,
  ICON_ERROR,
  Icon,
  MUTED_TEXT_CLASS,
  POPOVER_RESET_CLASS,
  buttonClass,
} from './style'

export type ErrorCenterOptions<M> = Readonly<{
  /** Names this list among the caller's error lists; leave it out when there is one. */
  key?: string
  errors: ReadonlyArray<TimestampedError>
  /** Whether the list is open; the caller's Model holds it. */
  open: boolean
  onRequestedOpen: M
  onRequestedClose: M
  /** Expected to close the list as well as empty it: the button goes away with the last error. */
  onClear: M
  /** The scope these errors belong to, named in the heading. */
  scope: string
  size: ButtonSize
}>

const errorItem = <M>(h: Html.H<M>, error: TimestampedError) =>
  h.li
    .key(globalThis.String(error.id))
    .class('flex gap-3 px-4 py-2.5')
    .children(
      h.span.class('mt-0.5 text-red-600 dark:text-red-400').children(Icon(h, ICON_ERROR, 'size-5')),
      h.div
        .class('min-w-0')
        .children(
          h.div
            .class('flex flex-wrap items-baseline gap-2')
            .children(
              h.span
                .class('font-mono text-xs font-bold text-red-600 dark:text-red-400')
                .children(error.type),
              h.span.class(`text-xs ${MUTED_TEXT_CLASS}`).children(error.time)
            ),
          h.p.class('text-sm [overflow-wrap:anywhere]').children(error.message)
        )
    )

/**
 * A button that opens a floating list of protocol errors, newest first, drawn with
 * `@effect/ui-kit`'s `Popover`.
 *
 * Used at both scopes: the connection panel passes the connection's errors, and each channel
 * card passes its own. Renders nothing when there is nothing to report. The count is the
 * label: "1 error" reads as a sentence where a bare badge needs the button to explain it.
 *
 * The list sits in the top layer, below its button with right edges aligned, so no card or
 * panel clips it.
 */
export const ErrorCenter = <M>(h: Html.H<M>, options: ErrorCenterOptions<M>) =>
  Array.match(options.errors, {
    onEmpty: () => null,
    onNonEmpty: (errors) =>
      Popover(h, {
        ...(options.key === undefined ? {} : { key: options.key }),
        props: {
          open: options.open,
          side: 'bottom',
          align: 'end',
          sideOffset: 8,
          collisionPadding: 8,
        },
        onEmit: {
          RequestedOpen: () => options.onRequestedOpen,
          RequestedClose: () => options.onRequestedClose,
          Settled: () => undefined,
        },
        view: (popover) =>
          h.div.class('relative').children(
            popover
              .trigger({ element: h.button.class(buttonClass('Danger', options.size)) })
              .children(
                Icon(h, ICON_ERROR),
                `${errors.length} error${errors.length === 1 ? '' : 's'}`
              ),
            popover.portal(h.dialog)?.children(
              popover.positioner(h.div.class(POPOVER_RESET_CLASS)).children(
                popover
                  .popup(h.div.class(`w-[420px] max-w-[90vw] text-left ${FLOATING_PANEL_CLASS}`))
                  .children(
                    h.div.class('flex items-center justify-between gap-4 px-4 py-2').children(
                      popover
                        .title(h.h3.class('text-sm font-bold'))
                        .children(`${options.scope} errors`),
                      Button(h, {
                        label: 'Clear',
                        onClick: options.onClear,
                        variant: 'Ghost',
                        size: 'Small',
                      })
                    ),
                    // NOTE: bounded in height because a rejected batch subscription can
                    // report hundreds of errors at once, which would otherwise push Clear
                    // off screen.
                    h.ul
                      .class(
                        `max-h-80 divide-y overflow-y-auto border-t ${DIVIDER_CLASS} divide-zinc-200 dark:divide-zinc-800`
                      )
                      .children(Array.map(errors, (error) => errorItem(h, error))),
                    errors.length >= MAX_ERRORS
                      ? h.p
                          .class(`border-t p-3 text-xs ${DIVIDER_CLASS} ${MUTED_TEXT_CLASS}`)
                          .children(
                            `Showing the most recent ${MAX_ERRORS}; older errors were dropped.`
                          )
                      : null
                  )
              )
            )
          ),
      }),
  })
