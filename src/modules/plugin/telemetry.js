// Anonymous usage statistics sent to the project's Umami instance.
//
// Privacy rules for everything in here: never send entity IDs, server URLs,
// titles, labels, service data or anything else the user typed. Only
// feature flags, HA domains/service names and counts leave the machine.
// Users can opt out in the global settings (telemetryEnabled: false).

const UMAMI_ENDPOINT = 'https://stats.traumwald.net/api/send'
const UMAMI_WEBSITE_ID = '1c6a5f60-f63d-4408-aeef-26b0d102a84d'
const HOSTNAME = 'sdha.traumwald.net'
const HEARTBEAT_INTERVAL_MS = 24 * 60 * 60 * 1000
const CONFIG_DEBOUNCE_MS = 60 * 1000

export function isTelemetryEnabled(globalSettings) {
  return globalSettings?.telemetryEnabled !== false
}

function domainOf(id) {
  return typeof id === 'string' && id.includes('.') ? id.split('.')[0] : ''
}

/**
 * Reduces an action's settings to the feature flags we want to count.
 * Must stay free of user-identifying content (see privacy rules above).
 */
export function buildConfigSnapshot(actionUuid, settings) {
  const display = settings.display ?? {}
  const button = settings.button ?? {}
  return {
    action: actionUuid?.endsWith('dual-state-entity') ? 'dual-state' : 'entity',
    controller: settings.controllerType ?? 'Keypad',
    domain: domainOf(display.entityId),
    customTitle: !!display.useCustomTitle,
    customLabels: !!display.useCustomButtonLabels,
    serviceIndicator: display.enableServiceIndicator !== false,
    iconSettings: display.iconSettings ?? 'PREFER_PLUGIN',
    iconLayout: display.iconLayout ?? 'STANDARD',
    background: display.backgroundColorEnd
      ? 'gradient'
      : display.backgroundColor
        ? 'solid'
        : 'none',
    shortPress: !!button.serviceShortPress?.serviceId,
    longPress: !!button.serviceLongPress?.serviceId,
    tap: !!button.serviceTap?.serviceId,
    rotation: !!button.serviceRotation?.serviceId
  }
}

export class Telemetry {
  #enabled = false
  // Until the global settings arrive we do not know whether the user opted out.
  #configured = false
  #installId = null
  #info = {}
  #configSignatures = new Map()
  #pendingConfigs = new Map()
  #heartbeatTimer = null
  #getUsage

  /**
   * @param {object} info - Stream Deck registration info (inInfo)
   * @param {() => object} getUsage - returns current usage counts for the heartbeat
   */
  constructor(info, getUsage) {
    this.#info = info ?? {}
    this.#getUsage = getUsage
  }

  /**
   * Applies global settings. Returns the install ID so the caller can persist
   * a freshly generated one.
   */
  configure(globalSettings) {
    this.#installId = globalSettings?.installId || this.#installId || crypto.randomUUID()
    const wasEnabled = this.#enabled
    this.#configured = true
    // Dev builds never report, so local testing does not skew the numbers.
    this.#enabled = isTelemetryEnabled(globalSettings) && !import.meta.env.DEV

    if (this.#enabled && !wasEnabled) {
      this.#track('plugin_start', this.#environment())
      this.#trackPageview()
      this.#heartbeatTimer = setInterval(() => {
        this.#track('heartbeat', { ...this.#environment(), ...this.#getUsage?.() })
        this.#trackPageview()
      }, HEARTBEAT_INTERVAL_MS)
    } else if (!this.#enabled && wasEnabled) {
      clearInterval(this.#heartbeatTimer)
      this.#heartbeatTimer = null
      this.#configSignatures.clear()
    }
    return this.#installId
  }

  /**
   * Sends the action's feature flags once per plugin run, and again when they
   * change. Debounced per action so an editing session in the PI (one
   * didReceiveSettings per change) only reports the final configuration.
   */
  trackConfig(context, actionUuid, settings) {
    // willAppear usually arrives before the global settings; the debounce below
    // gives them time to arrive, and the timer re-checks #enabled.
    if ((this.#configured && !this.#enabled) || !settings) return
    const snapshot = buildConfigSnapshot(actionUuid, settings)
    clearTimeout(this.#pendingConfigs.get(context))
    this.#pendingConfigs.set(
      context,
      setTimeout(() => {
        this.#pendingConfigs.delete(context)
        const signature = JSON.stringify(snapshot)
        if (!this.#enabled || this.#configSignatures.get(context) === signature) return
        this.#configSignatures.set(context, signature)
        this.#track('config_snapshot', snapshot)
      }, CONFIG_DEBOUNCE_MS)
    )
  }

  /** @param {'short'|'long'|'tap'|'rotate'} trigger */
  trackAction(trigger, serviceId) {
    if (!this.#enabled) return
    const [domain, service] = String(serviceId).split('.')
    this.#track('action', { trigger, domain: domain ?? '', service: service ?? '' })
  }

  #environment() {
    const devices = this.#info.devices ?? []
    return {
      version: this.#info.plugin?.version ?? '',
      app: this.#info.application?.version ?? '',
      platform: this.#info.application?.platform ?? '',
      devices: devices.length,
      deviceTypes: [...new Set(devices.map((d) => d.type))].sort().join(',')
    }
  }

  /**
   * Umami's dashboard (visitors, country, OS, language, ...) only counts page
   * views and ignores named events, so each start and each heartbeat also
   * reports one page view. The path carries the plugin version, which makes
   * the "Pages" panel show the version distribution.
   */
  #trackPageview() {
    const version = this.#info.plugin?.version
    this.#send({ url: version ? `/plugin/${version}` : '/plugin' })
  }

  #track(name, data) {
    this.#send({ url: '/plugin', name, data })
  }

  #send(payload) {
    const body = {
      type: 'event',
      payload: {
        website: UMAMI_WEBSITE_ID,
        hostname: HOSTNAME,
        language: navigator.language,
        id: this.#installId,
        ...payload
      }
    }
    fetch(UMAMI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true
    }).catch(() => {
      // Statistics are best effort; never disturb the plugin.
    })
  }
}
