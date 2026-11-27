import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import { RadioGroup } from '@effect/ui-kit'
import { Array, Option } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-foldkit-core'

export const ICON_FEED =
  'M2.25 18 9 11.25l4.306 4.306a11.95 11.95 0 0 1 5.814-5.518l2.74-1.22m0 0-5.94-2.281m5.94 2.28-2.28 5.941'
export const ICON_PLUS = 'M12 4.5v15m7.5-7.5h-15'
export const ICON_SWEEP =
  'm14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0'
export const ICON_PLAY =
  'M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z'
export const ICON_PAUSE = 'M15.75 5.25v13.5m-7.5-13.5v13.5'
export const ICON_COPY =
  'M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75'
export const ICON_CANDLES =
  'M7.5 3v3m0 9v6m0-15a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 7.5 15m0-9A1.5 1.5 0 0 1 9 7.5v6A1.5 1.5 0 0 1 7.5 15m9-12v6m0 6v6m0-12a1.5 1.5 0 0 0-1.5 1.5v3a1.5 1.5 0 0 0 1.5 1.5m0-6a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5'

/**
 * A radio group drawn as joined buttons, one per option, each captioned by its entry in
 * `labels`. The caller's Model holds the chosen value; `onPicked` hears what the user chose.
 * `key` names the group among the caller's radio groups.
 */
export const SegmentedRadioGroup = <M, Value extends string>(
  h: Html.H<M>,
  options: Readonly<{
    key: string
    label: string
    options: ReadonlyArray<Value>
    labels: Readonly<Record<Value, string>>
    value: Value
    onPicked: (value: Value) => M
  }>
) =>
  RadioGroup(h, {
    key: options.key,
    props: {
      value: options.value,
      items: Array.map(options.options, (value) => ({ value })),
    },
    onEmit: {
      Picked: ({ value }) =>
        Option.match(
          Array.findFirst(options.options, (option) => option === value),
          {
            onNone: () => undefined,
            onSome: options.onPicked,
          }
        ),
    },
    view: (radioGroup) =>
      radioGroup
        .root(
          h.div
            .attr('aria-label', options.label)
            .class(
              'inline-flex overflow-hidden rounded-md border border-zinc-300 dark:border-zinc-700'
            )
        )
        .children(
          Array.map(options.options, (value) =>
            radioGroup
              .radio({
                element: h.button
                  .key(value)
                  .class(
                    'border-r border-zinc-300 px-3 py-1.5 text-xs font-medium last:border-r-0 dark:border-zinc-700 data-[checked]:bg-zinc-200 data-[checked]:font-semibold dark:data-[checked]:bg-zinc-700 not-data-[checked]:text-zinc-600 not-data-[checked]:hover:bg-zinc-100 dark:not-data-[checked]:text-zinc-300 dark:not-data-[checked]:hover:bg-zinc-800'
                  ),
                value,
              })
              .children(h.span.children(options.labels[value]))
          )
        ),
  })

/** An external documentation link, sized by the text around it. */
export const DocLink = <M>(h: Html.H<M>, href: string, text: string) =>
  h.a
    .attrs({ href, target: '_blank', rel: 'noreferrer' })
    .class('text-sky-600 hover:underline dark:text-sky-400')
    .children(text)

/** A field with a help line under it that can carry a link, which plain helper text cannot. */
export const WithHelp = <M, F extends View.Children<M>, C extends View.Children<M>>(
  h: Html.H<M>,
  field: F,
  help: C
) =>
  h.div
    .class('flex min-w-0 flex-col gap-1')
    .children(field, h.p.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children(help))
