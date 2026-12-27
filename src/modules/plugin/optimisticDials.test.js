import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONFIRM_TIMEOUT_MS, OptimisticDials, predictRotation } from './optimisticDials.js'

const ABSOLUTE = '{"brightness_pct": {{rotationPercent}}}'
const RELATIVE = '{"brightness_step_pct": {{ticks * 5}}}'

const dialSettings = (serviceData, entityId = 'light.a', serviceId = 'light.turn_on') => ({
  optimisticUpdate: true,
  controllerType: 'Encoder',
  display: { entityId },
  button: { serviceRotation: { serviceId, entityId, serviceData } }
})
const light = (percent) => ({
  entity_id: 'light.a',
  state: percent ? 'on' : 'off',
  attributes: { brightness: percent ? percent * 2.55 : null }
})

describe('predictRotation', () => {
  const predict = (serviceId, serviceData) =>
    predictRotation({ serviceId, entityId: 'x.a', serviceData }, 'x.a', {
      ticks: 2,
      rotationPercent: 40,
      rotationAbsolute: 102
    })

  it.each([
    ['light.turn_on', ABSOLUTE, 40, false],
    ['light.turn_on', '{"brightness": {{rotationAbsolute}}}', 40, false],
    ['light.turn_on', RELATIVE, 10, true],
    ['cover.set_cover_position', '{"position": {{rotationPercent}}}', 40, false],
    ['media_player.volume_set', '{"volume_level": {{rotationPercent / 100}}}', 40, false]
  ])('%s %s', (serviceId, serviceData, percent, relative) => {
    const prediction = predict(serviceId, serviceData)
    expect(prediction.percent).toBeCloseTo(percent)
    expect(prediction.relative).toBe(relative)
  })

  it('returns null if the result cannot be told', () => {
    expect(predict('light.turn_on', '{"color_temp_kelvin": 3000}')).toBeNull()
    expect(predict('light.turn_on', '{"brightness": "{% raw %}{{ 5 }}{% endraw %}"}')).toBeNull()
    expect(predict('light.toggle', ABSOLUTE)).toBeNull()
  })
})

describe('OptimisticDials', () => {
  let dials, onRevert
  const report = (settings, state) => dials.report('c', settings, state, true)

  beforeEach(() => {
    vi.useFakeTimers()
    onRevert = vi.fn()
    dials = new OptimisticDials(onRevert)
  })
  afterEach(() => vi.useRealTimers())

  it('does nothing unless enabled', () => {
    const settings = { ...dialSettings(ABSOLUTE), optimisticUpdate: undefined }
    expect(report(settings, light(50))).toBeNull()
    expect(dials.rotate('c', settings, { rotationPercent: 60 })).toBeNull()
  })

  it('adds relative steps to what was already sent', () => {
    const settings = dialSettings(RELATIVE)
    report(settings, light(50))
    expect(dials.rotate('c', settings, { ticks: 2 }).value).toBe('60%')
    dials.sent('c')
    expect(dials.rotate('c', settings, { ticks: 1 }).value).toBe('65%')
  })

  it('shows the target until it is confirmed', () => {
    const settings = dialSettings(ABSOLUTE)
    expect(report(settings, light(50))).toBe(50)
    dials.rotate('c', settings, { rotationPercent: 80 })
    dials.sent('c')
    expect(report(settings, light(60))).toBeNull()
    expect(dials.feedback('c')).toEqual({ value: '80%', indicator: 80 })
    expect(report(settings, light(80))).toBe(80)
    expect(dials.feedback('c')).toBeNull()
  })

  it('reverts if the target is not confirmed', () => {
    const settings = dialSettings(ABSOLUTE)
    report(settings, light(50))
    dials.rotate('c', settings, { rotationPercent: 80 })
    vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS)
    expect(onRevert).toHaveBeenCalledWith('c', light(50))
  })

  it('shows a light being turned off elsewhere', () => {
    const settings = dialSettings(ABSOLUTE)
    report(settings, light(50))
    dials.rotate('c', settings, { rotationPercent: 80 })
    expect(report(settings, light(0))).toBe(0)
  })

  it('does not take a calculated value for the dial position', () => {
    expect(
      report(dialSettings('{"brightness_pct": {{rotationPercent / 2}}}'), light(80))
    ).toBeNull()
    expect(
      report(dialSettings('{"brightness_pct": {{100 - rotationPercent}}}'), light(50))
    ).toBeNull()
  })

  it('keeps the target while a cover is moving', () => {
    const settings = dialSettings(
      '{"position": {{rotationPercent}}}',
      'cover.a',
      'cover.set_cover_position'
    )
    const cover = (state, current_position) => ({
      entity_id: 'cover.a',
      state,
      attributes: { current_position }
    })
    report(settings, cover('closed', 0))
    dials.rotate('c', settings, { rotationPercent: 30 })
    for (const position of [0, 10, 20]) {
      expect(report(settings, cover('opening', position))).toBeNull()
      vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS - 1000)
    }
    expect(onRevert).not.toHaveBeenCalled()
  })
})
