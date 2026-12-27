<template>
  <span>Nothing to see here!</span>
</template>

<script setup>
import { GlobalSettings, Settings, DEFAULT_LABEL_FONT_SIZE } from '@/modules/common/settings'
import { StreamDeck } from '@/modules/common/streamdeck'
import { LruCache } from '@/modules/common/lruCache'
import { Homeassistant } from '@/modules/homeassistant/homeassistant'
import { EntityConfigFactory } from '@/modules/plugin/entityConfigFactoryNg'
import { SvgUtils, WIDTH, HEIGHT } from '@/modules/plugin/svgUtils'
import { CustomIconResolver, applyCustomIcon } from '@/modules/plugin/customIconResolver'
import { fetchRemoteYaml } from '@/modules/common/remoteConfig'
import { OptimisticDials } from '@/modules/plugin/optimisticDials'
import { Telemetry } from '@/modules/plugin/telemetry'
import nunjucksEnv from '../modules/common/nunjucksEnv.js'
import { onMounted, ref, shallowRef } from 'vue'
import defaultActiveStates from '../../public/config/active-states.yml'

let entityConfigFactory
let customIconResolver
let telemetry
const svgUtils = new SvgUtils()

const imageCache = new LruCache(30)

async function fetchEntityPictureAsDataUri(entityPictureUrl, serverUrl) {
  const fullUrl = entityPictureUrl.startsWith('http')
    ? entityPictureUrl
    : serverUrl.replace(/\/$/, '') + entityPictureUrl

  const cached = imageCache.get(fullUrl)
  if (cached) return cached

  try {
    const response = await fetch(fullUrl)
    if (!response.ok) return null
    const blob = await response.blob()
    const blobUrl = URL.createObjectURL(blob)
    return new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        URL.revokeObjectURL(blobUrl)
        const canvas = document.createElement('canvas')
        canvas.width = WIDTH
        canvas.height = HEIGHT
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, WIDTH, HEIGHT)
        const scale = Math.max(WIDTH / img.width, HEIGHT / img.height)
        const w = img.width * scale
        const h = img.height * scale
        ctx.drawImage(img, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h)
        const dataUri = canvas.toDataURL('image/jpeg', 0.2)
        imageCache.set(fullUrl, dataUri)
        resolve(dataUri)
      }
      img.onerror = () => {
        URL.revokeObjectURL(blobUrl)
        resolve(null)
      }
      img.src = blobUrl
    })
  } catch {
    return null
  }
}

// shallowRef: a deep ref would wrap the instances in reactive proxies,
// which breaks classes with private (#) members — private-field brand
// checks fail when `this` is the proxy instead of the raw instance.
const $SD = shallowRef(null)
const $HA = shallowRef(null)
let reconnectTimeout = null
const globalSettings = ref({})
const actionSettings = ref({})
const buttonLongpressTimeouts = new Map()
let haEntitySubscription = null
let subscriptionGeneration = 0
// Tracks the latest render started per context so stale async renders
// (slow entity picture fetch, SVG rasterization) never overwrite newer ones.
const renderGeneration = new Map()
// Last title sent per context (null = reset to user-defined title)
const lastSentTitle = new Map()

const activeStates = ref(defaultActiveStates)

const rotationTimeout = {}
const rotationAmount = {}
const rotationPercent = {}
const optimisticDials = new OptimisticDials((context, stateObject) =>
  renderState(context, stateObject.entity_id.split('.')[0], stateObject)
)

onMounted(async () => {
  window.connectElgatoStreamDeckSocket = (inPort, inPluginUUID, inRegisterEvent, inInfo) => {
    $SD.value = new StreamDeck(inPort, inPluginUUID, inRegisterEvent, inInfo, '{}')
    telemetry = new Telemetry($SD.value.info, countActions)

    $SD.value.on('globalsettings', (inGlobalSettings) => {
      $SD.value.log('Got global settings.')
      const originalJson = JSON.stringify(inGlobalSettings)
      const migratedSettings = { ...GlobalSettings.migrate(inGlobalSettings) }
      // The install ID is generated once and persisted, so it survives restarts.
      // Re-adding it here also restores it if a PI save dropped it.
      migratedSettings.installId = telemetry.configure(migratedSettings)
      if (JSON.stringify(migratedSettings) !== originalJson) {
        $SD.value.saveGlobalSettings(migratedSettings)
      }
      globalSettings.value = migratedSettings
      // Only a user-defined URL is loaded; otherwise the bundled theme is used.
      const configUrl = migratedSettings.displayConfiguration?.urlOverride
      const factory = new EntityConfigFactory(
        configUrl ? () => fetchRemoteYaml(configUrl) : null
      )
      entityConfigFactory = factory
      if (configUrl) {
        // Buttons may already have been drawn with the default config while
        // the custom theme was still loading; redraw them once it is in.
        factory.loaded.then(() => {
          if (entityConfigFactory === factory && $HA.value) {
            $HA.value.getStatesDebounced(entityStatesChanged)
          }
        })
      }
      reconnectDelayMs = RECONNECT_BASE_DELAY_MS
      connectHomeAssistant()
    })

    $SD.value.on('connected', () => {
      $SD.value.requestGlobalSettings()
    })

    $SD.value.on('keyDown', (message) => {
      buttonDown(message.context)
    })

    $SD.value.on('keyUp', (message) => {
      buttonUp(message.context)
    })

    $SD.value.on('willAppear', (message) => {
      let context = message.context
      rotationAmount[context] = 0
      // Keep accumulated rotationPercent across page changes (willAppear fires
      // on every page switch for the same context); only initialise once.
      if (rotationPercent[context] === undefined) {
        rotationPercent[context] = 0
      }
      actionSettings.value[context] = Settings.parse(message.payload.settings)
      telemetry.trackConfig(context, message.action, actionSettings.value[context])
      if ($HA.value) {
        $HA.value.getStatesDebounced(entityStatesChanged)
        resubscribeEntities()
      }
    })

    $SD.value.on('willDisappear', (message) => {
      let context = message.context
      delete actionSettings.value[context]
      renderGeneration.delete(context)
      lastSentTitle.delete(context)
      optimisticDials.settle(context)
      resubscribeEntities()
    })

    $SD.value.on('dialRotate', (message) => {
      let context = message.context
      let settings = actionSettings.value[context]
      if (!settings) return
      let scaledTicks = message.payload.ticks * (settings.rotationTickMultiplier || 1)
      let tickBucketSizeMs = settings.rotationTickBucketSizeMs ?? 300

      rotationAmount[context] += scaledTicks
      rotationPercent[context] += scaledTicks
      if (rotationPercent[context] < 0) {
        rotationPercent[context] = 0
      } else if (rotationPercent[context] > 100) {
        rotationPercent[context] = 100
      }

      const optimisticFeedback = optimisticDials.rotate(context, settings, rotationVariables(context))
      if (optimisticFeedback) $SD.value.setFeedback(context, optimisticFeedback)

      if (rotationTimeout[context]) return

      let serviceCall = () => {
        optimisticDials.sent(context)
        callService(
          context,
          settings.button.serviceRotation,
          'rotate',
          rotationVariables(context)
        )
        rotationAmount[context] = 0
        rotationTimeout[context] = null
      }

      if (tickBucketSizeMs > 0) {
        rotationTimeout[context] = setTimeout(serviceCall, tickBucketSizeMs)
      } else {
        serviceCall()
      }
    })

    $SD.value.on('dialDown', (message) => {
      buttonDown(message.context)
    })

    $SD.value.on('dialUp', (message) => {
      buttonUp(message.context)
    })

    $SD.value.on('touchTap', (message) => {
      let context = message.context
      let settings = actionSettings.value[context]
      if (!settings) return
      callService(context, settings.button.serviceTap, 'tap')
    })

    // After sleep the Home Assistant socket can be dead without ever firing a
    // close event, and timers may not have run. Start over with a fresh
    // connection, which also reloads all states and resubscribes.
    $SD.value.on('systemDidWakeUp', () => {
      if (!$HA.value) return
      logConnection('System woke up, reconnecting to Home Assistant')
      haEntitySubscription = null
      reconnectDelayMs = RECONNECT_BASE_DELAY_MS
      connectHomeAssistant()
    })

    $SD.value.on('didReceiveSettings', (message) => {
      let context = message.context
      rotationAmount[context] = 0
      if (rotationPercent[context] === undefined) {
        rotationPercent[context] = 0
      }
      actionSettings.value[context] = Settings.parse(message.payload.settings)
      telemetry.trackConfig(context, message.action, actionSettings.value[context])
      if ($HA.value) {
        $HA.value.getStatesDebounced(entityStatesChanged)
        resubscribeEntities()
      }
    })
  }

  await fetchActiveStates()
})

function rotationVariables(context) {
  return {
    ticks: rotationAmount[context],
    rotationPercent: rotationPercent[context],
    rotationAbsolute: 2.55 * rotationPercent[context]
  }
}

async function fetchActiveStates() {
  try {
    activeStates.value = await fetchRemoteYaml(
      'https://cdn.jsdelivr.net/gh/cgiesche/streamdeck-homeassistant@master/public/config/active-states.yml'
    )
  } catch (error) {
    console.log(`Failed to download updated active-states.yml: ${error}`)
  }
}

function connectHomeAssistant() {
  // A reconnect scheduled for the previous connection must not replace this one.
  window.clearTimeout(reconnectTimeout)
  console.log('Connecting to Home Assistant')
  if (globalSettings.value.serverUrl && globalSettings.value.accessToken) {
    if ($HA.value) {
      $HA.value.close()
    }
    console.log('Connecting to Home Assistant ' + globalSettings.value.serverUrl)
    $HA.value = new Homeassistant(
      globalSettings.value.serverUrl,
      globalSettings.value.accessToken,
      onHAConnected,
      onHAError,
      onHAClosed
    )
    const homeAssistant = $HA.value
    customIconResolver = new CustomIconResolver((set, icon) =>
      homeAssistant.getCustomIcon(set, icon)
    )
  }
}

const RECONNECT_BASE_DELAY_MS = 5000
const RECONNECT_MAX_DELAY_MS = 60000
let reconnectDelayMs = RECONNECT_BASE_DELAY_MS

// Connection lifecycle goes to the Stream Deck/OpenDeck log file, so dropped
// connections can be diagnosed after the fact.
function logConnection(message) {
  console.log(message)
  $SD.value?.log(message)
}

const onHAConnected = () => {
  logConnection('Connected to Home Assistant (heartbeat enabled)')
  reconnectDelayMs = RECONNECT_BASE_DELAY_MS
  const homeAssistant = $HA.value
  homeAssistant
    .subscribeEvent('homeassistant_started', () => {
      if ($HA.value !== homeAssistant) return
      customIconResolver.reset()
      homeAssistant.getStatesDebounced(entityStatesChanged)
    })
    .catch((error) => console.log(`Failed to subscribe to Home Assistant start: ${error}`))
  $HA.value.getStatesDebounced(entityStatesChanged)
  resubscribeEntities()
}

function onHAError(msg, { isAuthError = false } = {}) {
  logConnection(`Home Assistant connection error: ${msg}`)
  if (isAuthError) {
    // Retrying cannot fix an invalid token; wait for new global settings.
    haEntitySubscription = null
    showAlert()
    window.clearTimeout(reconnectTimeout)
    return
  }
  scheduleReconnect()
}

function onHAClosed(msg) {
  logConnection(
    `Home Assistant connection closed (${msg}), reconnecting in ${reconnectDelayMs / 1000}s`
  )
  scheduleReconnect()
}

function scheduleReconnect() {
  haEntitySubscription = null
  showAlert()
  window.clearTimeout(reconnectTimeout)
  reconnectTimeout = window.setTimeout(connectHomeAssistant, reconnectDelayMs)
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_DELAY_MS)
}

function getConfiguredEntityIds() {
  return [
    ...new Set(
      Object.values(actionSettings.value)
        .map((s) => s.display.entityId)
        .filter(Boolean)
    )
  ]
}

async function resubscribeEntities() {
  if (!$HA.value) return
  const generation = ++subscriptionGeneration

  if (haEntitySubscription) {
    const unsubscribe = haEntitySubscription
    haEntitySubscription = null
    try {
      await unsubscribe()
    } catch {
      // connection may already be gone
    }
  }

  const entityIds = getConfiguredEntityIds()
  if (entityIds.length === 0) return

  let subscription
  try {
    subscription = await $HA.value.subscribeEntitiesChanged(entityIds, entityStateChanged)
  } catch (e) {
    console.log(`Failed to subscribe to entity changes: ${e}`)
    return
  }

  if (generation !== subscriptionGeneration) {
    // A newer resubscribe started while we were awaiting; discard this one.
    try {
      await subscription?.()
    } catch {
      // ignore
    }
    return
  }
  haEntitySubscription = subscription
}

function showAlert() {
  Object.keys(actionSettings.value).forEach((key) => $SD.value.showAlert(key))
}

function entityStatesChanged(event) {
  event.forEach(updateState)
}

function entityStateChanged(event) {
  const newState = event?.variables?.trigger?.to_state
  if (newState) {
    updateState(newState)
  }
}

function updateState(stateMessage) {
  if (!stateMessage.entity_id) {
    console.log(`Missing entity_id in updated state: ${JSON.stringify(stateMessage)}`)
    return
  }

  let domain = stateMessage.entity_id.split('.')[0]
  let changedContexts = Object.keys(actionSettings.value).filter(
    (key) => actionSettings.value[key].display.entityId === stateMessage.entity_id
  )

  const enrichedState = {
    ...stateMessage,
    attributes: { ...stateMessage.attributes }
  }
  if (enrichedState.last_updated != null)
    enrichedState.attributes['last_updated'] = new Date(enrichedState.last_updated).toLocaleTimeString()
  if (enrichedState.last_changed != null)
    enrichedState.attributes['last_changed'] = new Date(enrichedState.last_changed).toLocaleTimeString()

  changedContexts.forEach((context) => renderState(context, domain, enrichedState))
}

function renderState(context, domain, stateObject) {
  const generation = (renderGeneration.get(context) ?? 0) + 1
  renderGeneration.set(context, generation)
  updateContextState(context, domain, stateObject, generation).catch((e) => {
    console.error(e)
    $SD.value.setImage(context, null)
    $SD.value.showAlert(context)
  })
}

function isEncoder(contextSettings) {
  return contextSettings.controllerType === 'Encoder'
}

async function updateContextState(currentContext, domain, stateObject, generation) {
  const isStale = () => renderGeneration.get(currentContext) !== generation
  let contextSettings = actionSettings.value[currentContext]
  if (!contextSettings) return
  let renderingConfig = entityConfigFactory.determineConfig(
    domain,
    stateObject,
    contextSettings.display
  )

  const showIndicators = contextSettings.display.enableServiceIndicator
  renderingConfig.isAction = contextSettings.button.serviceShortPress.serviceId && showIndicators
  renderingConfig.isMultiAction =
    contextSettings.button.serviceLongPress.serviceId && showIndicators
  renderingConfig.labelFontSize = contextSettings.display.labelFontSize ?? DEFAULT_LABEL_FONT_SIZE

  if (renderingConfig.rotationPercent !== undefined) {
    rotationPercent[currentContext] = renderingConfig.rotationPercent
  }
  const dialPercent = optimisticDials.report(
    currentContext,
    contextSettings,
    stateObject,
    renderingConfig.feedback?.indicator !== undefined
  )
  if (dialPercent !== null) rotationPercent[currentContext] = dialPercent

  if (contextSettings.display.useCustomTitle) {
    let state = stateObject.state
    let stateAttributes = stateObject.attributes
    renderingConfig.customTitle = nunjucksEnv.renderString(contextSettings.display.buttonTitle, {
      state,
      ...stateAttributes
    })
  }

  if (contextSettings.display.useCustomButtonLabels) {
    renderingConfig.labelTemplates = (contextSettings.display.buttonLabels ?? '').split('\n')
  }

  if (!renderingConfig.color) {
    renderingConfig.color =
      activeStates.value.includes(stateObject.state)
        ? entityConfigFactory.colors.active
        : entityConfigFactory.colors.neutral
  }

  // State-image keys never render the icon, so skip the lookup for them
  if (isEncoder(contextSettings) || !contextSettings.display.useStateImagesForOnOffStates) {
    await applyCustomIcon(renderingConfig, customIconResolver)
    if (isStale()) return
  }

  const entityPicture = stateObject.attributes?.entity_picture
  if (entityPicture && globalSettings.value?.serverUrl) {
    renderingConfig.backgroundImage = await fetchEntityPictureAsDataUri(
      entityPicture,
      globalSettings.value.serverUrl
    )
  }
  if (isStale()) return

  if (isEncoder(contextSettings)) {
    if (!renderingConfig.feedbackLayout) {
      renderingConfig.feedbackLayout = '$A1'
    }
    $SD.value.setFeedbackLayout(currentContext, { layout: renderingConfig.feedbackLayout })

    if (!renderingConfig.feedback) {
      renderingConfig.feedback = {}
    }
    renderingConfig.feedback.title = renderingConfig.customTitle ?? ''
    if (renderingConfig.feedback.value === undefined) {
      renderingConfig.feedback.value = svgUtils
        .renderTemplates(renderingConfig.labelTemplates, {
          ...stateObject.attributes,
          state: stateObject.state
        })
        .join(' ')
    }
    renderingConfig.feedback.icon = await svgUtils.svgToImageDataUri(
      svgUtils.renderButtonSVG({ ...renderingConfig, labelTemplates: [] }, stateObject),
      !renderingConfig.backgroundColor && !renderingConfig.backgroundImage
    )
    if (isStale()) return
    Object.assign(renderingConfig.feedback, optimisticDials.feedback(currentContext))
    $SD.value.setFeedback(currentContext, renderingConfig.feedback)
  } else if (contextSettings.display.useStateImagesForOnOffStates) {
    applyTitle(currentContext, renderingConfig.customTitle)
    if (activeStates.value.includes(stateObject.state)) {
      console.log('Setting state of ' + currentContext + ' to 1')
      $SD.value.setState(currentContext, 1)
    } else {
      console.log('Setting state of ' + currentContext + ' to 0')
      $SD.value.setState(currentContext, 0)
    }
  } else {
    applyTitle(currentContext, renderingConfig.customTitle)
    const image = await svgUtils.svgToImageDataUri(
      svgUtils.renderButtonSVG(renderingConfig, stateObject),
      !renderingConfig.backgroundColor && !renderingConfig.backgroundImage
    )
    if (isStale()) return
    $SD.value.setImage(currentContext, image)
  }
}

// Sends the custom title, or resets to the user-defined title when there is none.
// Only sends on change so a disabled custom title is cleared exactly once.
function applyTitle(context, customTitle) {
  const title = customTitle ?? null
  if (lastSentTitle.has(context) && lastSentTitle.get(context) === title) return
  lastSentTitle.set(context, title)
  if (title === null) {
    $SD.value.resetTitle(context)
  } else {
    $SD.value.setTitle(context, title)
  }
}

// Usage counts for the telemetry heartbeat (actions on the visible pages)
function countActions() {
  const all = Object.values(actionSettings.value)
  const dials = all.filter((s) => isEncoder(s)).length
  return { keys: all.length - dials, dials }
}

function buttonDown(context) {
  const timeout = setTimeout(buttonLongPress, 300, context)
  buttonLongpressTimeouts.set(context, timeout)
}

function buttonUp(context) {
  // If "long press timeout" is still present, we perform a normal press
  const lpTimeout = buttonLongpressTimeouts.get(context)
  if (lpTimeout) {
    clearTimeout(lpTimeout)
    buttonLongpressTimeouts.delete(context)
    buttonShortPress(context)
  }
}

function buttonShortPress(context) {
  let settings = actionSettings.value[context]
  if (!settings) return
  callService(context, settings.button.serviceShortPress, 'short')
}

function buttonLongPress(context) {
  buttonLongpressTimeouts.delete(context)
  let settings = actionSettings.value[context]
  if (!settings) return
  if (settings.button.serviceLongPress.serviceId) {
    callService(context, settings.button.serviceLongPress, 'long')
  } else {
    callService(context, settings.button.serviceShortPress, 'long')
  }
}

function callService(context, serviceToCall, trigger, serviceDataAttributes = {}) {
  if (!serviceToCall['serviceId']) return
  if (trigger !== 'rotate') optimisticDials.release(context)
  telemetry.trackAction(trigger, serviceToCall.serviceId)

  try {
    let serviceData = null
    if (serviceToCall.serviceData) {
      let renderedServiceData = nunjucksEnv.renderString(
        serviceToCall.serviceData,
        serviceDataAttributes
      )
      serviceData = JSON.parse(renderedServiceData)
    }

    if (serviceToCall.serviceId === 'streamdeck.open_url') {
      const url = serviceData?.url
      if (url) {
        $SD.value.openUrl(url)
      } else {
        $SD.value.showAlert(context)
      }
      return
    }

    const serviceIdParts = serviceToCall.serviceId.split('.')
    if ($HA.value) {
      $HA.value
        .callService(serviceIdParts[0], serviceIdParts[1], serviceToCall.entityId, serviceData)
        .catch((e) => {
          console.error(e)
          $SD.value.showAlert(context)
          // Newer ticks are still to be sent, or another action failed: keep the value.
          if (trigger === 'rotate' && !rotationTimeout[context]) optimisticDials.revert(context)
        })
    }
  } catch (e) {
    console.error(e)
    $SD.value.showAlert(context)
  }
}
</script>
