import {
  type DXLinkScheduler,
  DXLinkWebSocketClient,
  type DXLinkWebSocketConnector,
  type DXLinkWebSocketMessage,
} from '@dxfeed/dxlink-api'

/*
 * A real `DXLinkWebSocketClient` over a socket the test plays the server of, so a call goes
 * through the real dxLink RPC transport: the client sends CHANNEL_REQUEST, waits for
 * CHANNEL_OPENED, and only then sends CHANNEL_DATA.
 */

/** A clock that runs nothing: the tests here never wait for the client's timers. */
class IdleScheduler implements DXLinkScheduler {
  private readonly keys = new Set<string>()

  schedule = (_callback: () => void, _timeout: number, key: string) => {
    this.keys.add(key)
    return key
  }
  cancel = (key: string) => {
    this.keys.delete(key)
  }
  clear = () => {
    this.keys.clear()
  }
  has = (key: string) => this.keys.has(key)
}

/** The server end of a fake socket. */
class FakeServer implements DXLinkWebSocketConnector {
  readonly received: Array<DXLinkWebSocketMessage> = []
  private onOpen: () => void = () => {}
  private onMessage: (message: DXLinkWebSocketMessage) => void = () => {}

  constructor(private readonly url: string) {}

  getUrl = () => this.url
  start = () => {}
  stop = () => {}
  sendMessage = (message: DXLinkWebSocketMessage) => {
    this.received.push(message)
  }
  setOpenListener = (listener: () => void) => {
    this.onOpen = listener
  }
  setCloseListener = () => {}
  setMessageListener = (listener: (message: DXLinkWebSocketMessage) => void) => {
    this.onMessage = listener
  }

  open = () => {
    this.onOpen()
  }
  send = (message: DXLinkWebSocketMessage) => {
    this.onMessage(message)
  }
}

/** A client connected and authorized on a fake server, and that server's side of the wire. */
export const makeConnectedClient = () => {
  const servers: Array<FakeServer> = []
  const client = new DXLinkWebSocketClient({
    scheduler: new IdleScheduler(),
    connectorFactory: (url) => {
      const server = new FakeServer(url)
      servers.push(server)
      return server
    },
  })
  client.connect('wss://rpc.test')
  const [server] = servers
  if (server === undefined) {
    throw new Error('The client did not connect')
  }
  server.open()
  server.send({ type: 'SETUP', channel: 0, version: '1.0-test', keepaliveTimeout: 60 })
  server.send({ type: 'AUTH_STATE', channel: 0, state: 'AUTHORIZED' })

  const ofType = (type: string) => server.received.filter((message) => message.type === type)

  return {
    client,
    /** The channels the client requested, in order. */
    requestedChannels: (): ReadonlyArray<number> =>
      ofType('CHANNEL_REQUEST').map((message) => message.channel),
    /** The payloads the client sent on a channel, in order. */
    dataOn: (channel: number): ReadonlyArray<unknown> =>
      ofType('CHANNEL_DATA').flatMap((message) =>
        message.channel === channel && 'payload' in message ? [message.payload] : []
      ),
    /** The channels the client cancelled. */
    cancelledChannels: (): ReadonlyArray<number> =>
      ofType('CHANNEL_CANCEL').map((message) => message.channel),
    open: (channel: number) => {
      server.send({
        type: 'CHANNEL_OPENED',
        channel,
        service: 'demo.v1.OrderService',
        parameters: {},
      })
    },
    respond: (channel: number, payload: unknown) => {
      server.send({ type: 'CHANNEL_DATA', channel, payload })
    },
    close: (channel: number) => {
      server.send({ type: 'CHANNEL_CLOSED', channel })
    },
  }
}
