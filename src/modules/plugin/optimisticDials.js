import nunjucksEnv from '../common/nunjucksEnv.js'

// How long a value may be shown without being confirmed by Home Assistant.
export const CONFIRM_TIMEOUT_MS = 5000

const SAMPLE_VARIABLES = { ticks: 1, rotationPercent: 37, rotationAbsolute: 2.55 * 37 }

// Service data fields that tell which percentage an entity will end up at.
const PREDICTABLE_FIELDS = {
  'light.turn_on': {
    brightness_pct: { scale: 1 },
    brightness: { scale: 100 / 255 },
    brightness_step_pct: { scale: 1, relative: true },
    brightness_step: { scale: 100 / 255, relative: true }
  },
  'cover.set_cover_position': { position: { scale: 1 } },
  'media_player.volume_set': { volume_level: { scale: 100 } }
}

/**
 * Reads the percentage a rotation service call will set (or change by).
 * @returns {{percent: number, relative: boolean} | null} null if it cannot be told
 */
export function predictRotation(rotation, entityId, variables = SAMPLE_VARIABLES) {
  const fields = PREDICTABLE_FIELDS[rotation?.serviceId]
  if (!fields || !entityId || rotation.entityId !== entityId || !rotation.serviceData) return null
  try {
    const data = JSON.parse(nunjucksEnv.renderString(rotation.serviceData, variables))
    for (const [name, { scale, relative = false }] of Object.entries(fields)) {
      // Templates left for Home Assistant to render are not numeric here.
      const value = parseFloat(data[name])
      if (Number.isFinite(value) && Number(data[name]) === value) {
        return { percent: value * scale, relative }
      }
    }
  } catch {
    // Invalid service data is reported when the service is called.
  }
  return null
}

// Attributes holding the current value of the entities above.
const VALUE_ATTRIBUTES = {
  light: { name: 'brightness', scale: 100 / 255 },
  cover: { name: 'current_position', scale: 1 },
  media_player: { name: 'volume_level', scale: 100 }
}

export function currentPercent({ entity_id, state, attributes = {} }) {
  const domain = entity_id.split('.')[0]
  if (domain === 'light' && state === 'off') return 0
  const attribute = VALUE_ATTRIBUTES[domain]
  const value = attributes[attribute?.name]
  return typeof value === 'number' ? value * attribute.scale : null
}

const clamp = (percent) => Math.max(0, Math.min(100, percent))

/**
 * Shows the value a dial is being turned to before Home Assistant confirms it.
 * Dials passing on rotationPercent/rotationAbsolute unchanged also continue from
 * the reported value, which affects the values sent. Only for dials with
 * `optimisticUpdate` enabled.
 */
export class OptimisticDials {
  #dials = new Map()
  #onRevert

  /** @param {(context: string, stateObject: object) => void} onRevert - shows the last reported state again */
  constructor(onRevert) {
    this.#onRevert = onRevert
  }

  #predict(settings, variables) {
    if (settings.optimisticUpdate !== true || settings.controllerType !== 'Encoder') return null
    return predictRotation(settings.button.serviceRotation, settings.display.entityId, variables)
  }

  #startTimer(context) {
    return setTimeout(() => this.revert(context), CONFIRM_TIMEOUT_MS)
  }

  /** @returns {object | null} feedback to show for the new dial position */
  rotate(context, settings, variables) {
    const dial = this.#dials.get(context)
    const prediction = this.#predict(settings, variables)
    if (!prediction || dial?.stateObject.entity_id !== settings.display.entityId) return null

    dial.percent = clamp(prediction.percent + (prediction.relative ? dial.sentPercent : 0))
    clearTimeout(dial.pending?.timer)
    dial.pending = {
      // Both tell a light turned off elsewhere from one that is still off, or
      // that is off because the dial passed 0 % on its way.
      startState: dial.pending?.startState ?? dial.stateObject.state,
      reachedZero: dial.pending?.reachedZero || dial.percent === 0,
      timer: this.#startTimer(context)
    }
    return this.feedback(context)
  }

  /** The rotation so far was sent; further relative steps add to it. */
  sent(context) {
    const dial = this.#dials.get(context)
    if (dial) dial.sentPercent = dial.percent
  }

  /**
   * Processes a state reported by Home Assistant.
   * @returns {number | null} the value an absolute dial has to continue from
   */
  report(context, settings, stateObject, hasIndicator) {
    if (this.#dials.get(context)?.stateObject.entity_id !== stateObject.entity_id) {
      this.#forget(context)
    }
    const reported = currentPercent(stateObject)
    const prediction = this.#predict(settings)
    if (!prediction || reported === null) {
      this.#forget(context)
      return null
    }
    // Infinity: nothing shown yet, so the reported value is always taken over.
    const dial = this.#dials.get(context) ?? { percent: Infinity }
    this.#dials.set(context, Object.assign(dial, { stateObject, hasIndicator }))

    const isClose = Math.abs(reported - dial.percent) < 1
    if (dial.pending) {
      const { released, reachedZero, startState } = dial.pending
      const turnedOff =
        stateObject.state === 'off' && startState !== 'off' && dial.percent > 0 && !reachedZero
      const isConfirmed = isClose && dial.percent === dial.sentPercent
      if (!released && !turnedOff && !isConfirmed) {
        if (['opening', 'closing'].includes(stateObject.state)) {
          // Covers take a while, keep the target as long as they are moving.
          clearTimeout(dial.pending.timer)
          dial.pending.timer = this.#startTimer(context)
        }
        return null
      }
      this.settle(context)
    }
    // Absolute dials keep their exact value, e.g. 55 % is reported back as 54.9 %.
    // Relative steps are added to the reported value by Home Assistant.
    if (!isClose || prediction.relative) dial.percent = Math.round(reported)
    dial.sentPercent = dial.percent
    // Calculated values, e.g. rotationPercent / 2, are not the dial position.
    const isDialPosition =
      !prediction.relative && Math.abs(prediction.percent - SAMPLE_VARIABLES.rotationPercent) < 1
    return isDialPosition ? dial.percent : null
  }

  /** @returns {object | null} feedback replacing the one of the theme while waiting */
  feedback(context) {
    const dial = this.#dials.get(context)
    if (!dial?.pending) return null
    const percent = Math.round(dial.percent)
    return { value: `${percent}%`, ...(dial.hasIndicator && { indicator: percent }) }
  }

  /** Another action was triggered: show the next reported state, whatever it is. */
  release(context) {
    const pending = this.#dials.get(context)?.pending
    if (pending) pending.released = true
  }

  /** Stops waiting for a confirmation. */
  settle(context) {
    const dial = this.#dials.get(context)
    if (!dial?.pending) return false
    clearTimeout(dial.pending.timer)
    dial.pending = null
    return true
  }

  #forget(context) {
    this.settle(context)
    this.#dials.delete(context)
  }

  /** The value was not confirmed: go back to the last reported state. */
  revert(context) {
    if (this.settle(context)) this.#onRevert(context, this.#dials.get(context).stateObject)
  }
}
