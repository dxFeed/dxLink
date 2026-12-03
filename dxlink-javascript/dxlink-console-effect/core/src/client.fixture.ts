import {
  type DXLinkScheduler,
  DXLinkWebSocketClient,
  type DXLinkWebSocketConnector,
  type DXLinkWebSocketMessage,
} from '@dxfeed/dxlink-api'

import type { ClientParams } from './model'

/*
 * A real `DXLinkWebSocketClient` over a socket and a clock the test drives: the console
 * talks to the client exactly as it would in the browser, and the test plays the server.
 */

/** The server end of a fake socket: open it, send the client messages, close it. */
export class FakeServer implements DXLinkWebSocketConnector {
  readonly received: Array<DXLinkWebSocketMessage> = []
  private onOpen: () => void = () => {}
  private onClose: (reason: string, error: boolean, code?: number) => void = () => {}
  private onMessage: (message: DXLinkWebSocketMessage) => void = () => {}
  isStarted = false

  constructor(
    private readonly url: string,
    private readonly refuse: boolean
  ) {}

  getUrl = () => this.url
  start = () => {
    if (this.refuse) {
      throw new Error(`Invalid URL: ${this.url}`)
    }
    this.isStarted = true
  }
  stop = () => {
    this.isStarted = false
  }
  sendMessage = (message: DXLinkWebSocketMessage) => {
    this.received.push(message)
  }
  setOpenListener = (listener: () => void) => {
    this.onOpen = listener
  }
  setCloseListener = (listener: (reason: string, error: boolean, code?: number) => void) => {
    this.onClose = listener
  }
  setMessageListener = (listener: (message: DXLinkWebSocketMessage) => void) => {
    this.onMessage = listener
  }

  open = () => {
    this.onOpen()
  }
  send = (message: DXLinkWebSocketMessage) => {
    this.onMessage(message)
  }
  close = (reason = '', error = false, code?: number) => {
    this.onClose(reason, error, code)
  }

  /** The server's half of the handshake: SETUP, then the auth state of the connection. */
  setup = (auth: 'AUTHORIZED' | 'UNAUTHORIZED') => {
    this.send({ type: 'SETUP', channel: 0, version: '1.0-test', keepaliveTimeout: 60 })
    this.send({ type: 'AUTH_STATE', channel: 0, state: auth })
  }

  /** The tokens the client sent, in order. */
  tokens = (): ReadonlyArray<string> =>
    this.received.flatMap((message) =>
      message.type === 'AUTH' && typeof message['token'] === 'string' ? [message['token']] : []
    )
}

/** A clock that runs nothing until the test says so. */
export class ManualScheduler implements DXLinkScheduler {
  private readonly tasks = new Map<string, () => void>()

  schedule = (callback: () => void, _timeout: number, key: string) => {
    this.tasks.set(key, callback)
    return key
  }
  cancel = (key: string) => {
    this.tasks.delete(key)
  }
  clear = () => {
    this.tasks.clear()
  }
  has = (key: string) => this.tasks.has(key)

  /** Run the task scheduled under a key, as if its time had come. */
  run = (key: string) => {
    const task = this.tasks.get(key)
    this.tasks.delete(key)
    task?.()
  }
}

/** The scheduler key of the client's reconnect attempt. */
export const RECONNECT_TASK = 'DXLWS_RECONNECT'

/**
 * A factory for `DxLinkClientFactory` whose clients connect to fake servers. `servers` holds
 * one per connection attempt, newest last; a URL containing a space is refused at once, as
 * the browser refuses an invalid WebSocket URL.
 */
export const makeFakeClients = () => {
  const servers: Array<FakeServer> = []
  const scheduler = new ManualScheduler()
  const clients: Array<DXLinkWebSocketClient> = []
  const factory = (params: ClientParams) => {
    const client = new DXLinkWebSocketClient({
      keepaliveInterval: params.keepaliveInterval,
      keepaliveTimeout: params.keepaliveTimeout,
      acceptKeepaliveTimeout: params.acceptKeepaliveTimeout,
      maxReconnectAttempts: 1,
      scheduler,
      connectorFactory: (url) => {
        const server = new FakeServer(url, url.includes(' '))
        servers.push(server)
        return server
      },
    })
    clients.push(client)
    return client
  }
  const server = (): FakeServer => {
    const latest = servers.at(-1)
    if (latest === undefined) {
      throw new Error('No client has connected yet')
    }
    return latest
  }

  return { factory, servers, server, scheduler, clients }
}
