import { describe, it, expect, vi, beforeEach } from 'vitest'

const fakeConnection = vi.hoisted(() => ({ current: null }))

vi.mock('home-assistant-js-websocket', () => ({
  createConnection: vi.fn(async () => fakeConnection.current),
  createLongLivedTokenAuth: vi.fn(() => ({})),
  ERR_CANNOT_CONNECT: 1,
  ERR_INVALID_AUTH: 2,
  ERR_CONNECTION_LOST: 3,
  ERR_HASS_HOST_REQUIRED: 4,
  ERR_INVALID_HTTPS_TO_HTTP: 5
}))

import { Homeassistant } from './homeassistant.js'

function createFakeConnection() {
  const listeners = {}
  return {
    connected: true,
    addEventListener: vi.fn((event, listener) => (listeners[event] = listener)),
    fire: (event) => listeners[event]?.(),
    close: vi.fn()
  }
}

async function connect(onClose) {
  let ready
  const connected = new Promise((resolve) => (ready = resolve))
  const ha = new Homeassistant('http://ha.example', 'token', ready, vi.fn(), onClose)
  await connected
  return ha
}

describe('Homeassistant', () => {
  beforeEach(() => {
    fakeConnection.current = createFakeConnection()
  })

  it('closes the library connection when it drops, so only the caller reconnects', async () => {
    const onClose = vi.fn()
    const ha = await connect(onClose)

    fakeConnection.current.fire('disconnected')

    expect(fakeConnection.current.close).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledWith('socket closed')
    ha.close()
  })

  it('does not report a close the caller requested itself', async () => {
    const onClose = vi.fn()
    const ha = await connect(onClose)

    ha.close()
    fakeConnection.current.fire('disconnected')

    expect(onClose).not.toHaveBeenCalled()
  })
})
