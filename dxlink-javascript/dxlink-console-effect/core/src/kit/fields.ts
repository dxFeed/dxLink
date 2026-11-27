import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import { Combobox, Select } from '@effect/ui-kit'
import { Array, Option, String } from 'effect'

import {
  FIELD_CLASS,
  FLOATING_PANEL_CLASS,
  HELPER_CLASS,
  ICON_CHECK,
  ICON_CHEVRON_DOWN,
  INVALID_HELPER_CLASS,
  Icon,
  LABEL_CLASS,
  POPOVER_RESET_CLASS,
} from './style'

const FIELD_SHELL_CLASS = 'flex min-w-0 flex-col gap-1'

const FLOATING_LIST_CLASS = `w-(--anchor-width) min-w-40 overflow-hidden ${FLOATING_PANEL_CLASS}`

const FLOATING_LIST_SCROLL_CLASS = 'max-h-60 overflow-y-auto py-1'

const FLOATING_OPTION_CLASS =
  'group flex cursor-pointer items-center gap-2 px-3 py-1.5 select-none data-[highlighted]:bg-zinc-100 data-[selected]:font-semibold data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 dark:data-[highlighted]:bg-zinc-800'

/** Below the field, left edges aligned, flipping above when there is no room below. */
const FLOATING_LIST_PLACEMENT = {
  side: 'bottom',
  align: 'start',
  sideOffset: 4,
  collisionPadding: 8,
} as const

const fieldDataAttributes = (disabled: boolean, invalid: boolean) => ({
  'data-disabled': disabled ? '' : undefined,
  'data-invalid': invalid ? '' : undefined,
  'aria-invalid': invalid ? 'true' : undefined,
})

const helperLine = <M>(h: Html.H<M>, id: string, text: string, invalid: boolean) =>
  h.p
    .id(id)
    .class(invalid ? INVALID_HELPER_CLASS : HELPER_CLASS)
    .children(text)

export type TextFieldOptions<M> = Readonly<{
  /** Unique on the page: it ties the label and the help line to the input. */
  id: string
  label: string
  value: string
  /** Without it the field is read-only to the user, as a field that only shows a value. */
  onInput?: (value: string) => M
  type?: string
  placeholder?: string
  helperText?: string
  disabled?: boolean
  invalid?: boolean
  monospace?: boolean
}>

/** A labelled single-line input whose value the caller's Model holds. */
export const TextField = <M>(h: Html.H<M>, options: TextFieldOptions<M>) => {
  const disabled = options.disabled ?? false
  const invalid = options.invalid ?? false
  const helperId = `${options.id}-description`
  const input = h.input
    .id(options.id)
    .attrs({
      type: options.type ?? 'text',
      autocomplete: 'off',
      placeholder: options.placeholder,
      'aria-describedby': options.helperText === undefined ? undefined : helperId,
      ...fieldDataAttributes(disabled, invalid),
    })
    .disabled(disabled)
    .class(options.monospace === true ? `${FIELD_CLASS} font-mono` : FIELD_CLASS)
    .value(options.value)
  const onInput = options.onInput

  return h.div
    .class(FIELD_SHELL_CLASS)
    .children(
      h.label.attr('for', options.id).class(LABEL_CLASS).children(options.label),
      onInput === undefined ? input : input.on('input', ({ value }) => onInput(value)),
      options.helperText === undefined ? null : helperLine(h, helperId, options.helperText, invalid)
    )
}

/** A labelled multi-line monospace input whose value the caller's Model holds. */
export const TextArea = <M>(
  h: Html.H<M>,
  options: Readonly<{
    /** Unique on the page: it ties the label and the help line to the textarea. */
    id: string
    label: string
    value: string
    onInput?: (value: string) => M
    rows?: number
    helperText?: string
    disabled?: boolean
    readOnly?: boolean
    invalid?: boolean
  }>
) => {
  const disabled = options.disabled ?? false
  const invalid = options.invalid ?? false
  const helperId = `${options.id}-description`
  const textarea = h.textarea
    .id(options.id)
    .attrs({
      rows: globalThis.String(options.rows ?? 6),
      spellcheck: 'false',
      readonly: options.readOnly === true ? '' : undefined,
      'aria-describedby': options.helperText === undefined ? undefined : helperId,
      ...fieldDataAttributes(disabled, invalid),
    })
    .disabled(disabled)
    .class(`${FIELD_CLASS} font-mono text-xs leading-relaxed`)
    .value(options.value)
  const onInput = options.onInput

  return h.div
    .class(FIELD_SHELL_CLASS)
    .children(
      h.label.attr('for', options.id).class(LABEL_CLASS).children(options.label),
      onInput === undefined ? textarea : textarea.on('input', ({ value }) => onInput(value)),
      options.helperText === undefined ? null : helperLine(h, helperId, options.helperText, invalid)
    )
}

/** A labelled checkbox whose state the caller's Model holds. */
export const Checkbox = <M>(
  h: Html.H<M>,
  options: Readonly<{
    /** Unique on the page: it ties the label to the box. */
    id: string
    label: string
    checked: boolean
    onToggle: (checked: boolean) => M
    disabled?: boolean
  }>
) => {
  const disabled = options.disabled ?? false
  const box = h.button
    .id(options.id)
    .attrs({
      type: 'button',
      role: 'checkbox',
      'aria-checked': options.checked ? 'true' : 'false',
      'data-checked': options.checked ? '' : undefined,
      'data-disabled': disabled ? '' : undefined,
    })
    .disabled(disabled)
    .class(
      'flex size-4 shrink-0 items-center justify-center rounded border border-zinc-400 text-white data-[checked]:border-sky-600 data-[checked]:bg-sky-600 data-[disabled]:opacity-50 dark:border-zinc-600'
    )
    .children(options.checked ? Icon(h, ICON_CHECK, 'size-3') : null)

  return h.div
    .class('inline-flex items-center gap-2')
    .children(
      disabled ? box : box.on('click', options.onToggle(!options.checked)),
      h.label
        .attr('for', options.id)
        .class('cursor-pointer text-sm select-none')
        .children(options.label)
    )
}

/**
 * A titled section that can be collapsed. The caller's Model owns whether it is open; the
 * content stays in the page while collapsed, hidden.
 */
export const Accordion = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: Readonly<{
    /** Unique on the page: it ties the heading button to the section it discloses. */
    id: string
    title: string
    open: boolean
    onToggle: (open: boolean) => M
    children: C
  }>
) => {
  const panelId = `${options.id}-panel`

  return h.div.class('rounded-lg border border-zinc-200 dark:border-zinc-800').children(
    h.button
      .id(options.id)
      .attrs({
        type: 'button',
        'aria-expanded': options.open ? 'true' : 'false',
        'aria-controls': panelId,
      })
      .class('flex w-full items-center justify-between gap-2 px-4 py-3 text-left font-semibold')
      .on('click', options.onToggle(!options.open))
      .children(
        options.title,
        Icon(
          h,
          ICON_CHEVRON_DOWN,
          options.open ? 'size-5 rotate-180 transition-transform' : 'size-5 transition-transform'
        )
      ),
    h.div
      .id(panelId)
      .attrs({
        role: 'region',
        'aria-labelledby': options.id,
        hidden: options.open ? undefined : '',
      })
      .children(h.div.class('px-4 pb-4').children(options.children))
  )
}

/** One option of a floating list: a check mark that shows only on the selected one, and its label. */
const floatingOptionContent = <M>(h: Html.H<M>, label: string) =>
  h.span
    .class('flex min-w-0 items-center gap-2')
    .children(
      Icon(
        h,
        ICON_CHECK,
        'invisible size-4 text-sky-600 group-data-[selected]:visible dark:text-sky-400'
      ),
      h.span.class('truncate').children(label)
    )

export type ListboxOption<Value extends string = string> = Readonly<{
  value: Value
  label: string
  isDisabled?: boolean
}>

/**
 * A labelled single-select drawn with `@effect/ui-kit`'s `Select`: a button that reads like a
 * text field and opens a floating list of options under it.
 *
 * The caller's Model holds both the selected value and whether the list is open, and the
 * caller handles the three requests: `onRequestedOpen` and `onRequestedClose` set its open
 * flag, `onPicked` stores the value (and closes the list: the Select asks for that too).
 * `key` names this field among the caller's Kit fields, so two fields of one component need
 * different keys. The list sits in the top layer, so no scrolling ancestor clips it.
 */
export const ListboxField = <M, Value extends string>(
  h: Html.H<M>,
  config: Readonly<{
    key: string
    label: string
    options: ReadonlyArray<ListboxOption<Value>>
    maybeValue: Option.Option<Value>
    open: boolean
    /** Shown on the button while nothing is selected. */
    placeholder?: string
    helperText?: string
    disabled?: boolean
    onRequestedOpen: M
    onRequestedClose: M
    onPicked: (value: Value) => M
  }>
) => {
  const helperId = h.id('listbox-description', config.key)
  const findOption = (value: string) =>
    Array.findFirst(config.options, (option) => option.value === value)

  return Select(h, {
    key: config.key,
    props: {
      open: config.open,
      value: Option.getOrNull(config.maybeValue),
      items: Array.map(config.options, (option) => ({
        value: option.value,
        label: option.label,
        disabled: option.isDisabled ?? false,
      })),
      placeholder: config.placeholder ?? '',
      disabled: config.disabled ?? false,
      alignItemWithTrigger: false,
      ...FLOATING_LIST_PLACEMENT,
    },
    onEmit: {
      RequestedOpen: () => config.onRequestedOpen,
      RequestedClose: () => config.onRequestedClose,
      Picked: ({ value }) =>
        typeof value === 'string'
          ? Option.match(findOption(value), {
              onNone: () => undefined,
              onSome: (option) => config.onPicked(option.value),
            })
          : undefined,
      Settled: () => undefined,
    },
    view: (select) =>
      h.div.class(FIELD_SHELL_CLASS).children(
        select.label(h.div.class(LABEL_CLASS)).children(config.label),
        select
          .trigger(
            h.button
              .attr('aria-describedby', config.helperText === undefined ? undefined : helperId)
              .class(`group cursor-pointer text-left ${FIELD_CLASS}`)
          )
          .children(
            h.span
              .class('flex w-full items-center justify-between gap-2')
              .children(
                select.value(
                  h.span.class(
                    'truncate data-[placeholder]:text-zinc-500 dark:data-[placeholder]:text-zinc-400'
                  )
                ),
                select
                  .icon(h.span)
                  .children(
                    Icon(
                      h,
                      ICON_CHEVRON_DOWN,
                      'size-4 text-zinc-500 transition-transform group-data-[popup-open]:rotate-180'
                    )
                  )
              )
          ),
        select.positioner(h.div.class(POPOVER_RESET_CLASS)).children(
          select.popup(h.div.class(FLOATING_LIST_CLASS)).children(
            select.list(h.div.class(FLOATING_LIST_SCROLL_CLASS)).children(
              Array.map(config.options, (option) =>
                select
                  .item({
                    element: h.div.class(FLOATING_OPTION_CLASS),
                    value: option.value,
                  })
                  .children(floatingOptionContent(h, option.label))
              )
            )
          )
        ),
        config.helperText === undefined ? null : helperLine(h, helperId, config.helperText, false)
      ),
  })
}

/**
 * The items a free-text field offers for what is typed in it.
 *
 * What is typed always comes first, followed by the suggestions that contain it, ignoring
 * case. The first item is the one Enter commits, so committing never replaces the typed text
 * with a suggestion the user did not choose. While the field holds exactly one of the
 * suggestions, every other suggestion follows it, so reopening the list after a pick shows the
 * alternatives again. An empty field offers every suggestion, and text that no suggestion
 * contains offers nothing, so no list opens for it.
 */
export const filterSuggestions = (
  suggestions: ReadonlyArray<string>,
  text: string
): ReadonlyArray<string> => {
  const query = String.toLowerCase(text.trim())

  if (query === '') {
    return suggestions
  }
  const others = Array.filter(suggestions, (suggestion) => suggestion !== text)
  const offered = Array.contains(suggestions, text)
    ? others
    : Array.filter(others, (suggestion) => String.toLowerCase(suggestion).includes(query))

  return Array.match(offered, {
    onEmpty: () => [],
    onNonEmpty: (matches) => Array.prepend(matches, text),
  })
}

/**
 * A labelled free-text input drawn with `@effect/ui-kit`'s `Combobox`: typing filters a
 * floating list of suggestions under the input (see {@link filterSuggestions}), and picking
 * one writes it into the input. The field stays free text — a value that is not among the
 * suggestions is kept as typed.
 *
 * The caller's Model holds the text and whether the list is open. `onInput` stores new text,
 * typed or picked; `onRequestedOpen` and `onRequestedClose` set the open flag. The list only
 * shows while there is something to offer. `key` names this field among the caller's Kit
 * fields. The list sits in the top layer, so no scrolling ancestor clips it.
 */
export const ComboboxField = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  config: Readonly<{
    key: string
    label: string
    text: string
    open: boolean
    /** Everything the field can suggest; the field narrows it to what matches the text. */
    suggestions: ReadonlyArray<string>
    placeholder?: string
    /** A help line under the input, which can carry a link. */
    helper?: C
    disabled?: boolean
    invalid?: boolean
    monospace?: boolean
    onInput: (text: string) => M
    onRequestedOpen: M
    onRequestedClose: M
  }>
) => {
  const helperId = h.id('combobox-description', config.key)
  const items = Array.map(filterSuggestions(config.suggestions, config.text), (suggestion) => ({
    value: suggestion,
    label: suggestion,
  }))
  const disabled = config.disabled ?? false
  const invalid = config.invalid ?? false

  return Combobox(h, {
    key: config.key,
    props: {
      open: config.open && Array.isReadonlyArrayNonEmpty(items),
      inputValue: config.text,
      items,
      filter: 'none',
      value: Array.contains(config.suggestions, config.text) ? config.text : null,
      disabled,
      ...FLOATING_LIST_PLACEMENT,
    },
    onEmit: {
      RequestedOpen: () => config.onRequestedOpen,
      RequestedClose: () => config.onRequestedClose,
      Picked: ({ value }) => (typeof value === 'string' ? config.onInput(value) : undefined),
      RequestedInputValue: ({ inputValue }) => config.onInput(inputValue),
      Highlighted: () => undefined,
      Settled: () => undefined,
    },
    view: (combobox) =>
      h.div.class(FIELD_SHELL_CLASS).children(
        combobox.label(h.div.class(LABEL_CLASS)).children(config.label),
        combobox.inputGroup(h.div.class('relative')).children(
          combobox.input(
            h.input
              .attrs({
                autocomplete: 'off',
                placeholder: config.placeholder,
                'aria-describedby': config.helper === undefined ? undefined : helperId,
                ...fieldDataAttributes(disabled, invalid),
              })
              .class(
                config.monospace === true ? `pr-9 font-mono ${FIELD_CLASS}` : `pr-9 ${FIELD_CLASS}`
              )
          ),
          Array.isReadonlyArrayNonEmpty(config.suggestions)
            ? combobox
                .trigger(
                  h.button
                    .attr('aria-label', `${config.label} suggestions`)
                    .class(
                      'absolute inset-y-0 right-0 flex cursor-pointer items-center px-2.5 text-zinc-500 hover:text-zinc-900 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 dark:hover:text-zinc-100'
                    )
                )
                .children(Icon(h, ICON_CHEVRON_DOWN))
            : null
        ),
        combobox
          .positioner(h.div.class(POPOVER_RESET_CLASS))
          .children(
            combobox
              .popup(h.div.class(FLOATING_LIST_CLASS))
              .children(
                combobox
                  .list(h.div.class(FLOATING_LIST_SCROLL_CLASS))
                  .children(
                    Array.map(combobox.items, (item) =>
                      combobox
                        .item({ element: h.div.class(FLOATING_OPTION_CLASS), value: item.value })
                        .children(floatingOptionContent(h, item.label))
                    )
                  )
              )
          ),
        config.helper === undefined
          ? null
          : h.p.id(helperId).class(HELPER_CLASS).children(config.helper)
      ),
  })
}
