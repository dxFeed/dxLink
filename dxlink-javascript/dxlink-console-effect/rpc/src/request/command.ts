import { Command, Query } from '@effect/ui'
import { HtmlFiles } from '@effect/ui/html'
import { Array, Effect, Option, Schema } from 'effect'
import { HttpClient } from 'effect/http'

import type { FileRegistry } from '@bufbuild/protobuf'

import { Descriptors, Summary } from '../domain'
import { RpcRegistry, resolveMethod } from '../service'
import { RpcRequestMessage } from './message'
import { CheckedRequest } from './model'

/**
 * Retain a registry and hand its plain summary, with the identity it was retained under,
 * to the Model. The registry is retained before the summary is returned, so by the time
 * the form shows a service the registry can resolve it.
 */
const publishRegistry = Effect.fnUntraced(function* (
  source: string,
  registry: FileRegistry
): Effect.fn.Return<RpcRequestMessage, Descriptors.DescriptorSetError, RpcRegistry> {
  const services = yield* Effect.try({
    try: () => Summary.summarizeRegistry(registry),
    catch: (cause) =>
      new Descriptors.DescriptorSetError({ message: Descriptors.describeFailure(cause), cause }),
  })
  const store = yield* RpcRegistry
  const registryId = yield* store.add(registry)

  return RpcRequestMessage.SucceededLoadDescriptors({ registryId, source, services })
})

/** Fetch a descriptor set from an endpoint and retain its registry. */
export class LoadDescriptorUrl extends Command.Service<LoadDescriptorUrl>()(
  'rpc/LoadDescriptorUrl',
  { args: { url: Schema.String }, success: RpcRequestMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* RpcRegistry
      const client = yield* HttpClient.HttpClient

      return ({ url }) =>
        Descriptors.fetchDescriptorSet(url).pipe(
          Effect.flatMap((registry) => publishRegistry(url, registry)),
          Effect.catch((error) =>
            Effect.succeed(
              RpcRequestMessage.FailedLoadDescriptors({ source: url, reason: error.message })
            )
          ),
          Effect.provideService(RpcRegistry, store),
          Effect.provideService(HttpClient.HttpClient, client)
        )
    })
  )
}

export const DESCRIPTOR_FILE_TYPES: ReadonlyArray<string> = ['.binpb', '.bin', '.pb', '.json']

/**
 * Let the user pick a descriptor-set file and retain its registry. The file never leaves
 * this Command: the Model learns its name and what it declares, or why it could not be read.
 */
export class LoadDescriptorFile extends Command.Service<LoadDescriptorFile>()(
  'rpc/LoadDescriptorFile',
  { success: RpcRequestMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* RpcRegistry

      return Effect.fn('LoadDescriptorFile')(function* () {
        const picked = yield* HtmlFiles.Files.use((files) =>
          files.pick({ accept: DESCRIPTOR_FILE_TYPES })
        )
        const maybeFile = Array.head(picked.files)
        if (Option.isNone(maybeFile)) {
          return RpcRequestMessage.CancelledLoadDescriptorFile()
        }
        const file = maybeFile.value
        const source = file.name

        return yield* HtmlFiles.readAsBytes(file).pipe(
          Effect.mapError(
            (error) =>
              new Descriptors.DescriptorSetError({
                message: Descriptors.describeFailure(error.cause),
                cause: error.cause,
              })
          ),
          Effect.flatMap(Descriptors.decodeRegistry),
          Effect.flatMap((registry) => publishRegistry(source, registry)),
          Effect.catch((error) =>
            Effect.succeed(
              RpcRequestMessage.FailedLoadDescriptors({ source, reason: error.message })
            )
          ),
          Effect.provideService(RpcRegistry, store)
        )
      })
    })
  )
}

/**
 * Check the request JSON against the input message of the method it names, in the registry
 * it names: `None` when it fits, or what is wrong with it. Fails, with the reason in words
 * for the user, when that method cannot be resolved, which is the case once its registry is
 * not retained.
 */
export const validateRequest = ({
  registryId,
  serviceName,
  methodName,
  json,
}: CheckedRequest): Effect.Effect<Option.Option<string>, string, RpcRegistry> =>
  resolveMethod({ registryId, serviceName, methodLocalName: methodName }).pipe(
    Effect.flatMap(({ method }) => Descriptors.requestError(method.input, json)),
    Effect.mapError((error) => error.message)
  )

/**
 * The verdict on a request, as the form shows it and gates "Open channel" on. A query
 * rather than a Command because the verdict belongs to the request it is about: the cache
 * keeps one per registry, method and text, so an answer about an earlier text or an earlier
 * selection is never taken for one about the current request.
 */
export class ValidateRequest extends Query.Service<ValidateRequest>()('rpc/ValidateRequest', {
  args: CheckedRequest,
  success: Schema.Option(Schema.String),
  error: Schema.String,
  staleTime: 'Infinity',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* RpcRegistry

      return (request) => Effect.provideService(validateRequest(request), RpcRegistry, store)
    })
  )
}
