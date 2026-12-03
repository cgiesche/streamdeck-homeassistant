import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Telemetry, buildConfigSnapshot, isTelemetryEnabled } from './telemetry.js'

const settings = {
  controllerType: 'Keypad',
  display: {
    entityId: 'light.living_room_ceiling',
    useCustomTitle: true,
    buttonTitle: 'Secret title',
    useCustomButtonLabels: false,
    buttonLabels: 'my label',
    iconSettings: 'PREFER_HA',
    iconLayout: 'STANDARD',
    backgroundColor: '#123456',
    backgroundColorEnd: ''
  },
  button: {
    serviceShortPress: {
      serviceId: 'light.toggle',
      entityId: 'light.living_room_ceiling',
      serviceData: '{"brightness": 3}'
    },
    serviceLongPress: { serviceId: '', entityId: '', serviceData: '' },
    serviceTap: { serviceId: '', entityId: '', serviceData: '' },
    serviceRotation: { serviceId: '', entityId: '', serviceData: '' }
  }
}

describe('isTelemetryEnabled', () => {
  it('is on by default and off only when explicitly disabled', () => {
    expect(isTelemetryEnabled(undefined)).toBe(true)
    expect(isTelemetryEnabled({})).toBe(true)
    expect(isTelemetryEnabled({ telemetryEnabled: true })).toBe(true)
    expect(isTelemetryEnabled({ telemetryEnabled: false })).toBe(false)
  })
})

describe('buildConfigSnapshot', () => {
  it('reports feature flags and the domain only', () => {
    expect(buildConfigSnapshot('de.perdoctus.streamdeck.homeassistant.entity', settings)).toEqual({
      action: 'entity',
      controller: 'Keypad',
      domain: 'light',
      customTitle: true,
      customLabels: false,
      serviceIndicator: true,
      iconSettings: 'PREFER_HA',
      iconLayout: 'STANDARD',
      background: 'solid',
      shortPress: true,
      longPress: false,
      tap: false,
      rotation: false
    })
  })

  it('never contains user-entered content', () => {
    const json = JSON.stringify(buildConfigSnapshot('x', settings))
    for (const secret of [
      'living_room_ceiling',
      'Secret title',
      'my label',
      'brightness',
      '#123456'
    ]) {
      expect(json).not.toContain(secret)
    }
  })
})

describe('Telemetry', () => {
  let fetchMock

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubEnv('DEV', false)
    fetchMock = vi.fn(() => Promise.resolve())
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const sentEvents = () => fetchMock.mock.calls.map(([, opts]) => JSON.parse(opts.body).payload)

  it('sends nothing when the user opted out', () => {
    const telemetry = new Telemetry({}, () => ({}))
    telemetry.configure({ telemetryEnabled: false, installId: 'abc' })
    telemetry.trackAction('short', 'light.toggle')
    telemetry.trackConfig('ctx', 'x', settings)
    vi.advanceTimersByTime(61_000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps an existing install ID and generates one otherwise', () => {
    expect(new Telemetry({}).configure({ installId: 'abc' })).toBe('abc')
    expect(new Telemetry({}).configure({})).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('sends plugin_start and actions with the install ID', () => {
    const telemetry = new Telemetry({ plugin: { version: '1.2.3' } })
    telemetry.configure({ installId: 'abc' })
    telemetry.trackAction('long', 'light.turn_on')
    const [start, action] = sentEvents().filter((e) => e.name)
    expect(start).toMatchObject({ name: 'plugin_start', id: 'abc', data: { version: '1.2.3' } })
    expect(action).toMatchObject({
      name: 'action',
      data: { trigger: 'long', domain: 'light', service: 'turn_on' }
    })
  })

  it('sends a page view on start and with every heartbeat, but not per action', () => {
    const telemetry = new Telemetry({ plugin: { version: '1.2.3' } })
    telemetry.configure({ installId: 'abc' })
    telemetry.trackAction('short', 'light.toggle')
    const pageviews = () => sentEvents().filter((e) => !e.name)
    expect(pageviews()).toEqual([
      expect.objectContaining({ url: '/plugin/1.2.3', id: 'abc', hostname: 'sdha.traumwald.net' })
    ])
    expect(pageviews()[0]).not.toHaveProperty('data')
    vi.advanceTimersByTime(24 * 60 * 60 * 1000)
    expect(pageviews()).toHaveLength(2)
    expect(sentEvents().filter((e) => e.name === 'heartbeat')).toHaveLength(1)
  })

  it('debounces config snapshots and skips unchanged ones', () => {
    const telemetry = new Telemetry({})
    // willAppear before the global settings arrived
    telemetry.trackConfig('ctx', 'x', settings)
    telemetry.configure({ installId: 'abc' })
    telemetry.trackConfig('ctx', 'x', settings)
    vi.advanceTimersByTime(61_000)
    telemetry.trackConfig('ctx', 'x', settings)
    vi.advanceTimersByTime(61_000)
    expect(sentEvents().filter((e) => e.name === 'config_snapshot')).toHaveLength(1)
  })
})
