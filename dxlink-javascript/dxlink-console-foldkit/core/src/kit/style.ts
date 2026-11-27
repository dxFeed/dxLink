import type { Html } from '@effect/ui/html'
import { Match } from 'effect'

import type { Tone } from '../channel/plugin'

/*
 * The console's look, as view functions.
 *
 * Core and every channel package render through these, so the console reads as one surface
 * and its palette lives in one place. Each function takes the caller's `h`, which keeps the
 * messages it wires in the caller's own message type.
 *
 * Colours come in light and dark pairs selected by a `dark` class on an ancestor: the page
 * that hosts the console decides the mode, and the console only follows it.
 */

export const CARD_CLASS =
  'rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900'

export const MUTED_TEXT_CLASS = 'text-zinc-500 dark:text-zinc-400'

export const DIVIDER_CLASS = 'border-zinc-200 dark:border-zinc-800'

export const FIELD_CLASS =
  'w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30 data-[disabled]:cursor-not-allowed data-[disabled]:bg-zinc-100 data-[disabled]:text-zinc-500 data-[invalid]:border-red-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:data-[disabled]:bg-zinc-800 dark:data-[disabled]:text-zinc-500'

export const LABEL_CLASS = 'text-xs font-medium text-zinc-600 dark:text-zinc-400'

export const HELPER_CLASS = 'text-xs text-zinc-500 dark:text-zinc-400'

export const INVALID_HELPER_CLASS = 'text-xs text-red-600 dark:text-red-400'

/**
 * The surface of a panel that floats over the page: the error list, or the option list of a
 * Listbox or Combobox field.
 *
 * Such a panel sits in the browser's top layer, so no card or scrolling ancestor clips it. It
 * keeps its place in the document, so it still follows the `dark` class of its ancestors; it
 * sets its own text colour and size so it reads the same wherever it is drawn.
 */
export const FLOATING_PANEL_CLASS =
  'z-50 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 shadow-lg focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100'

/**
 * The reset of an element the browser shows as a popover — a kit positioner — which the
 * browser would otherwise give a border, padding, a background and a scrollbar.
 */
export const POPOVER_RESET_CLASS = 'm-0 overflow-visible border-0 bg-transparent p-0'

export type ButtonVariant = 'Primary' | 'Outline' | 'Ghost' | 'Danger'

export type ButtonSize = 'Small' | 'Medium'

const BUTTON_BASE_CLASS =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50'

const buttonVariantClass = (variant: ButtonVariant): string =>
  Match.value(variant).pipe(
    Match.when(
      'Primary',
      () =>
        'bg-sky-600 text-white hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 dark:text-zinc-950'
    ),
    Match.when(
      'Outline',
      () =>
        'border border-zinc-300 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800'
    ),
    Match.when(
      'Ghost',
      () => 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
    ),
    Match.when(
      'Danger',
      () =>
        'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950'
    ),
    Match.exhaustive
  )

const buttonSizeClass = (size: ButtonSize): string =>
  size === 'Small' ? 'h-8 px-2.5 text-xs' : 'h-10 px-4 text-sm'

/** The classes of a button, for elements that have to look like one without being one. */
export const buttonClass = (variant: ButtonVariant, size: ButtonSize = 'Medium'): string =>
  `${BUTTON_BASE_CLASS} ${buttonVariantClass(variant)} ${buttonSizeClass(size)}`

export const ICON_CHEVRON_DOWN = 'm19.5 8.25-7.5 7.5-7.5-7.5'
export const ICON_CLOSE = 'M6 18 18 6M6 6l12 12'
export const ICON_CHECK = 'm4.5 12.75 6 6 9-13.5'
export const ICON_ERROR =
  'M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z'

/** A 24×24 outline icon from SVG path data, sized by the surrounding text. */
export const Icon = <M>(h: Html.H<M>, path: string, className = 'size-4') =>
  h.svg
    .class(`${className} shrink-0`)
    .attrs({
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'aria-hidden': 'true',
    })
    .children(h.path.attrs({ 'stroke-linecap': 'round', 'stroke-linejoin': 'round', d: path }))

/**
 * A button. Without `onClick` it does nothing on its own, as a `submit` button of a form.
 * A disabled button keeps its look through `data-disabled` as well as the native attribute.
 * The result is the builder, so the caller can add attributes of its own.
 */
export const Button = <M>(
  h: Html.H<M>,
  options: Readonly<{
    label: string
    onClick?: M
    variant?: ButtonVariant
    size?: ButtonSize
    type?: 'button' | 'submit'
    disabled?: boolean
    iconPath?: string
  }>
) => {
  const disabled = options.disabled ?? false
  const button = h.button
    .attrs({
      type: options.type ?? 'button',
      'data-disabled': disabled ? '' : undefined,
    })
    .disabled(disabled)
    .class(buttonClass(options.variant ?? 'Outline', options.size ?? 'Medium'))
    .children(options.iconPath === undefined ? null : Icon(h, options.iconPath), options.label)

  return options.onClick === undefined || disabled ? button : button.on('click', options.onClick)
}

/** A square button that shows only an icon; `label` is what assistive technology reads. */
export const IconButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    label: string
    iconPath: string
    onClick: M
    iconClass?: string
  }>
) =>
  h.button
    .attrs({ type: 'button', 'aria-label': options.label, title: options.label })
    .class(
      'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-zinc-600 transition-colors hover:bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50 dark:text-zinc-300 dark:hover:bg-zinc-800'
    )
    .on('click', options.onClick)
    .children(Icon(h, options.iconPath, options.iconClass ?? 'size-5'))

const toneClass = (tone: Tone): string =>
  Match.value(tone).pipe(
    Match.when(
      'Neutral',
      () => 'border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300'
    ),
    Match.when(
      'Success',
      () =>
        'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-zinc-950'
    ),
    Match.when(
      'Warning',
      () => 'border-amber-500 text-amber-700 dark:border-amber-500 dark:text-amber-300'
    ),
    Match.when('Danger', () => 'border-red-500 text-red-700 dark:border-red-500 dark:text-red-300'),
    Match.exhaustive
  )

/** A short status, coloured by its tone. */
export const Chip = <M>(h: Html.H<M>, label: string, tone: Tone) =>
  h.span
    .class(
      `inline-flex h-6 max-w-full items-center rounded-full border px-2.5 text-xs font-medium whitespace-nowrap ${toneClass(tone)}`
    )
    .children(h.span.class('truncate').children(label))

/** An inline message: `Danger` for something that failed, `Neutral` for a note. */
export const Notice = <M>(h: Html.H<M>, text: string, tone: 'Neutral' | 'Danger' | 'Warning') =>
  h.div
    .attr('role', tone === 'Neutral' ? 'note' : 'alert')
    .class(
      Match.value(tone).pipe(
        Match.when(
          'Neutral',
          () =>
            'rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300'
        ),
        Match.when(
          'Warning',
          () =>
            'rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'
        ),
        Match.when(
          'Danger',
          () =>
            'rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200'
        ),
        Match.exhaustive
      )
    )
    .children(text)

/** A small uppercase heading over a group of controls. */
export const SectionLabel = <M>(h: Html.H<M>, text: string) =>
  h.h3
    .class('text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400')
    .children(text)

/** A value shown as preformatted, wrapped JSON. */
export const JsonBlock = <M>(h: Html.H<M>, text: string) =>
  h.pre
    .class(
      'max-h-96 overflow-auto rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200'
    )
    .children(text)
