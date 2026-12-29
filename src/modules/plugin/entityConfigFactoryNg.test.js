import { describe, it, expect } from 'vitest'
import { EntityConfigFactory } from './entityConfigFactoryNg.js'

const theme = {
  light: {
    icon: 'mdi:lightbulb',
    color: "{% if state == 'on' %}#FFCC00{% endif %}"
  }
}

async function factoryWith(config) {
  const factory = new EntityConfigFactory(() => Promise.resolve(config))
  await factory.loaded
  return factory
}

function stateOf(state) {
  return { entity_id: 'light.test', state, attributes: {} }
}

describe('EntityConfigFactory icon color', () => {
  const light = {
    entity_id: 'light.test',
    state: 'on',
    attributes: { rgb_color: [255, 0, 0], hs_color: [120, 50] }
  }

  it('uses the light color when no icon color is set', async () => {
    const factory = await factoryWith(theme)
    expect(factory.determineConfig('light', light, {}).color).toBe('#ff0000')
    expect(factory.determineConfig('light', light, { iconColor: '' }).color).toBe('#ff0000')
  })

  it('renders the icon color per button', async () => {
    const factory = await factoryWith(theme)
    const colorOf = (iconColor) => factory.determineConfig('light', light, { iconColor }).color
    expect(colorOf('#00f')).toBe('#00f')
    expect(colorOf('hsl({{ hs_color[0] }}, 100%, 50%)')).toBe('hsl(120, 100%, 50%)')
  })

  it('keeps the default color when the template renders empty', async () => {
    const factory = await factoryWith(theme)
    const iconColor = '{% if hs_color %}hsl({{ hs_color[0] }}, 100%, 50%){% endif %}'
    const off = { ...light, state: 'off', attributes: { hs_color: null } }
    expect(factory.determineConfig('light', light, { iconColor }).color).toBe('hsl(120, 100%, 50%)')
    expect(factory.determineConfig('light', off, { iconColor }).color).toBe('')
  })
})

describe('EntityConfigFactory templating', () => {
  it('renders a conditional template', async () => {
    const factory = await factoryWith(theme)
    const config = factory.determineConfig('light', stateOf('on'), {})
    expect(config.color).toBe('#FFCC00')
  })

  it('returns an empty value instead of the raw template when it renders empty', async () => {
    const factory = await factoryWith(theme)
    const config = factory.determineConfig('light', stateOf('off'), {})
    expect(config.color).toBe('')
    expect(config.icon).toBe('mdi:lightbulb')
  })

  it('resolves loaded with the remote config applied', async () => {
    const factory = await factoryWith(theme)
    expect(factory.displayConfiguration).toBe(theme)
  })

  it('resolves loaded even when the config fails to load', async () => {
    const factory = new EntityConfigFactory(() => Promise.reject(new Error('offline')))
    await expect(factory.loaded).resolves.toBeUndefined()
  })
})
