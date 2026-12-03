import { Array, Effect, Option, Predicate, Schema, String, pipe } from 'effect'

import { MAX_KEEPALIVE_SECONDS } from '@dxfeed/dxlink-console-effect-core'

import {
  type ConsoleConfigInput,
  type ConsoleConfigLock,
  type KeepaliveConfig,
  isConsoleConfigLock,
} from '@dxfeed/dxlink-console-effect-core'

/**
 * One configuration source, as this app reads it.
 *
 * Wider than {@link ConsoleConfigInput} because two of the things a deployment can set are
 * not core's business: the RPC descriptor-set URL, which belongs to that one plugin, and
 * whether the host pinned it.
 */
export type AppConsoleInput = Readonly<{
  /** The part of the profile the console core understands. */
  core: ConsoleConfigInput
  /** Seeds the RPC plugin's descriptor-set URL. */
  descriptorSetUrl?: string
  /** Whether the host pinned the descriptor-set URL. Only the injected config may. */
  descriptorSetUrlLocked?: boolean
}>

const DESCRIPTOR_SET_URL_LOCK = 'descriptorSetUrl'

/** A setting written as text: trimmed, and never blank. */
const SettingText = Schema.Trim.pipe(Schema.decodeTo(Schema.NonEmptyString))

/**
 * Keepalive timings are whole seconds from 1 to {@link MAX_KEEPALIVE_SECONDS}, the range the
 * connection form accepts: zero would schedule the client's keepalive at once, and a longer
 * delay overflows the browser's timer. Anything else is a mistake worth reporting.
 */
const Seconds = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_KEEPALIVE_SECONDS }))

const SettingObject = Schema.Record(Schema.String, Schema.Unknown)

const SettingList = Schema.Array(Schema.Unknown)

const decodeText = Schema.decodeUnknownOption(SettingText)
const decodeSeconds = Schema.decodeUnknownOption(Seconds)
const decodeObject = Schema.decodeUnknownOption(SettingObject)
const decodeList = Schema.decodeUnknownOption(SettingList)

/** The fields a present value contributes to an object literal; none when it is absent. */
const some = <Value, Fields extends object>(
  maybeValue: Option.Option<Value>,
  toFields: (value: Value) => Fields
): Fields | Record<string, never> =>
  Option.match(maybeValue, { onNone: () => ({}), onSome: toFields })

const warn = (detail: string): Effect.Effect<void> =>
  Effect.logWarning(`Console configuration: ${detail}; falling back to the default.`)

/**
 * Decode one optional setting. An absent value is `None`; a present value that does not
 * decode is `None` too, with a warning, so the layer below decides instead.
 */
const readSetting = Effect.fnUntraced(function* <A>(
  value: unknown,
  decode: (input: unknown) => Option.Option<A>,
  detail: string
): Effect.fn.Return<Option.Option<A>> {
  if (value === undefined) {
    return Option.none()
  }
  const decoded = decode(value)
  if (Option.isNone(decoded)) {
    yield* warn(detail)
  }

  return decoded
})

const readKeepalive = Effect.fnUntraced(function* (
  value: unknown
): Effect.fn.Return<Option.Option<Partial<KeepaliveConfig>>> {
  const maybeRecord = yield* readSetting(value, decodeObject, '`keepalive` must be an object')
  if (Option.isNone(maybeRecord)) {
    return Option.none()
  }
  const read = (key: keyof KeepaliveConfig) =>
    readSetting(
      maybeRecord.value[key],
      decodeSeconds,
      `\`keepalive.${key}\` must be a whole number of seconds from 1 to ${MAX_KEEPALIVE_SECONDS}`
    )
  const keepalive: Partial<KeepaliveConfig> = {
    ...some(yield* read('interval'), (interval) => ({ interval })),
    ...some(yield* read('timeout'), (timeout) => ({ timeout })),
    ...some(yield* read('acceptTimeout'), (acceptTimeout) => ({ acceptTimeout })),
  }

  return Array.isArrayEmpty(Object.keys(keepalive)) ? Option.none() : Option.some(keepalive)
})

/**
 * Channel kinds from an untrusted list.
 *
 * Kept as written: with an open kind vocabulary, only the registered plugins know which
 * names mean anything, so validation happens where the plugin list is rather than here.
 * Duplicates and blanks go, since neither can have been meant.
 */
const readKindList = Effect.fnUntraced(function* (
  values: ReadonlyArray<unknown>,
  field: string
): Effect.fn.Return<ReadonlyArray<string>> {
  const kinds = Array.getSomes(Array.map(values, (value) => decodeText(value)))
  if (kinds.length !== values.length) {
    yield* warn(`\`${field}\` contains entries that are not channel-kind names`)
  }

  return Array.dedupe(kinds)
})

/**
 * Split the `locked` list into the field groups core understands and the descriptor-set URL,
 * which is the RPC plugin's business.
 */
const readLocks = Effect.fnUntraced(function* (
  values: ReadonlyArray<unknown>
): Effect.fn.Return<
  Readonly<{ core: ReadonlyArray<ConsoleConfigLock>; descriptorSetUrl: boolean }>
> {
  const dropped = Array.filter(
    values,
    (value) => !isConsoleConfigLock(value) && value !== DESCRIPTOR_SET_URL_LOCK
  )
  if (Array.isArrayNonEmpty(dropped)) {
    yield* warn(
      `\`locked\` names unknown fields (${Array.join(Array.map(dropped, globalThis.String), ', ')})`
    )
  }

  return {
    core: Array.dedupe(Array.filter(values, isConsoleConfigLock)),
    descriptorSetUrl: Array.contains(values, DESCRIPTOR_SET_URL_LOCK),
  }
})

/** The kinds a list setting names, or `None` when it is absent, malformed or names none. */
const readKinds = Effect.fnUntraced(function* (
  value: unknown,
  field: string
): Effect.fn.Return<Option.Option<Array.NonEmptyReadonlyArray<string>>> {
  const maybeValues = yield* readSetting(value, decodeList, `\`${field}\` must be an array`)
  if (Option.isNone(maybeValues)) {
    return Option.none()
  }

  return Option.liftPredicate(
    yield* readKindList(maybeValues.value, field),
    Array.isReadonlyArrayNonEmpty
  )
})

/**
 * Read the profile a host injected into the page as `window.__DXLINK_CONFIG__` — the seam a
 * gateway substitutes at serve time so one static build covers many deployments.
 *
 * Everything is validated: unknown keys are ignored, and a bad value falls back to the layer
 * below with a warning rather than taking the console down. The parameter is `unknown`
 * because the argument is normally `window`, whose type knows nothing about a property a
 * host adds at serve time.
 */
export const readInjectedConfig = Effect.fn('readInjectedConfig')(function* (
  host: unknown
): Effect.fn.Return<AppConsoleInput> {
  const raw = Predicate.hasProperty(host, '__DXLINK_CONFIG__') ? host.__DXLINK_CONFIG__ : undefined
  const maybeConfig = yield* readSetting(
    raw,
    decodeObject,
    '`window.__DXLINK_CONFIG__` must be an object'
  )
  if (Option.isNone(maybeConfig)) {
    return { core: {} }
  }
  const config = maybeConfig.value
  const maybeLocks = yield* pipe(
    yield* readSetting(config['locked'], decodeList, '`locked` must be an array'),
    Option.match({
      onNone: () => Effect.succeedNone,
      onSome: (values) => Effect.asSome(readLocks(values)),
    })
  )
  const maybeKinds = yield* readKinds(config['channelKinds'], 'channelKinds')
  const maybeWsUrl = yield* readSetting(
    config['wsUrl'],
    decodeText,
    '`wsUrl` must be a non-empty string'
  )
  const maybeKeepalive = yield* readKeepalive(config['keepalive'])
  const maybeDescriptorSetUrl = yield* readSetting(
    config['descriptorSetUrl'],
    decodeText,
    '`descriptorSetUrl` must be a non-empty string'
  )

  return {
    core: {
      ...some(maybeWsUrl, (wsUrl) => ({ wsUrl })),
      ...some(maybeKeepalive, (keepalive) => ({ keepalive })),
      ...some(maybeKinds, (channelKinds) => ({ channelKinds })),
      ...some(maybeLocks, (locks) => ({ locked: locks.core })),
    },
    ...some(maybeDescriptorSetUrl, (descriptorSetUrl) => ({ descriptorSetUrl })),
    ...some(maybeLocks, (locks) => ({ descriptorSetUrlLocked: locks.descriptorSetUrl })),
  }
})

/**
 * Read the profile from the page URL's query string, so a link can carry a whole debugging
 * setup: `?ws=wss://host&descriptors=/proto/docs&channels=rpc`.
 *
 * Keepalive is deliberately absent: it is a deployment tuning knob rather than something
 * worth putting in a link, and the connection form already exposes it. Locking is absent
 * too, by design — only the injected config may pin a field.
 */
export const readSearchConfig = Effect.fn('readSearchConfig')(function* (
  search: string
): Effect.fn.Return<AppConsoleInput> {
  const params = new URLSearchParams(search)
  const maybeKinds = yield* pipe(
    Option.fromNullishOr(params.get('channels')),
    Option.match({
      onNone: () => Effect.succeedNone,
      onSome: (channels) =>
        Effect.map(
          readKindList(String.split(channels, ','), 'channels'),
          Option.liftPredicate(Array.isReadonlyArrayNonEmpty)
        ),
    })
  )

  return {
    core: {
      ...some(decodeText(params.get('ws')), (wsUrl) => ({ wsUrl })),
      ...some(maybeKinds, (channelKinds) => ({ channelKinds })),
    },
    ...some(decodeText(params.get('descriptors')), (descriptorSetUrl) => ({ descriptorSetUrl })),
  }
})
