# StreamDeck Home Assistant Plugin

Control and monitor your Home Assistant entities directly from an Elgato Stream Deck. Buttons display real-time state with dynamic icons, colors, and labels. Works with virtually any HA entity — the plugin automatically picks the right icon and layout for recognized domains and falls back gracefully for everything else.

![Example buttons](doc/example.png)

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Initial Setup (Global Settings)](#initial-setup-global-settings)
- [Quick Start: Your First Button](#quick-start-your-first-button)
- [Which Action Should I Use?](#which-action-should-i-use)
- [Button Configuration](#button-configuration)
- [Special Services](#special-services)
- [Display Themes & Customization](#display-themes--customization)
- [Template Variables](#template-variables)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## Features

- **Real-time state display** — button icons and colors update instantly as entity states change
- **Generic entity support** — any HA entity works out of the box, even if its domain has no dedicated icon
- **Stream Deck keys and Stream Deck + dials** — configure short press, long press, touchscreen tap, and dial rotation independently
- **Flexible button layout** — icon on top, at the bottom, or filling the whole button; solid or gradient backgrounds; adjustable label font size
- **Entity pictures** — entities with an `entity_picture` (e.g. album art of a media player, a person's photo) use it as the button background
- **Nunjucks templates** — use live entity attributes in button titles and labels
- **Jinja2 templates in service data** — compute dynamic values server-side in Home Assistant
- **Customizable display themes** — swap or extend the built-in YAML display config to change icons, colors, and labels globally
- **Icon source control** — choose plugin icons, Home Assistant entity icons (including [Custom Icons](https://github.com/thomasloven/hass-custom_icons)), or hide them entirely
- **Visual service indicators** — a colored corner marker shows whether a button has a press action configured

## Requirements

- Stream Deck software **6.9** or newer on **Windows 10+** or **macOS 10.11+**
- A Home Assistant instance reachable from the computer running the Stream Deck software
- A Home Assistant **long-lived access token of an admin user** (see [Access Token](#access-token))

## Installation

### Via the Stream Deck Store

Install directly from the [official Stream Deck Store](https://apps.elgato.com/plugins/de.perdoctus.streamdeck.homeassistant) — search for "Home Assistant".

### Manual installation

1. Download the latest `.streamDeckPlugin` release from the [GitHub releases page](https://github.com/cgiesche/streamdeck-homeassistant/releases).
2. Double-click the downloaded file — Stream Deck will install it automatically.
3. **macOS users:** if the double-click method does not work, see the [manual installation steps on Reddit](https://www.reddit.com/r/homeassistant/comments/laq2g4/homeassistant_streamdeck_plugin_dynamic_not_just/glu0zep/).

## Initial Setup (Global Settings)

After adding any plugin button to your Stream Deck, open its Property Inspector (the settings panel below the Stream Deck canvas) and fill in the **Global Settings**. These settings apply to every button.

### Server URL

The base URL of your Home Assistant instance, exactly as you open it in the browser:

- Local network (no SSL): `http://192.168.1.100:8123`
- Remote / SSL: `https://ha.mydomain.net:8123`

### Access Token

Create a **Long-Lived Access Token** from your Home Assistant profile page (*Security* tab, at the bottom). The token must belong to an **admin user**, because the plugin calls services via the `execute_script` command, which Home Assistant restricts to admins.

See the [HA documentation](https://developers.home-assistant.io/docs/auth_api/#long-lived-access-token) for step-by-step instructions.

### Custom Theme URL

Leave empty to use the built-in theme, or point to your own YAML file (see [Display Themes](#display-themes--customization)).

### Connect

Click **Save and connect**. Once connected, the Global Settings collapse into a small status bar showing your server URL. Click the **⚙** icon in that bar to edit them again.

### Anonymous Usage Statistics

To see which features are actually used, the plugin sends anonymous usage statistics to a self-hosted [Umami](https://umami.is) instance (`stats.traumwald.net`). It is **enabled by default** and can be turned off at any time with the **Send anonymous usage statistics** toggle in the Global Settings.

What is sent:

- Plugin version, Stream Deck app version, operating system, number and type of connected devices
- Per button: which features are enabled (custom title, custom labels, icon settings, background, which triggers are configured) and the Home Assistant *domain* of the entity (e.g. `light`)
- Per press, tap, or rotation: the trigger type and the called service name (e.g. `light` / `toggle`)
- A random installation ID, generated once, so installations can be counted

What is **never** sent: entity IDs, your server URL or access token, titles, labels, service data, or anything else you typed.

## Quick Start: Your First Button

Two things to know up front:

1. **What a button shows and what it does are configured separately.** Picking an entity on the *Appearance* tab only makes the button *display* that entity. Pressing the button does nothing until you also configure an action on the *Short Press* tab.
2. **Changes are only applied when you click _Save configuration_** at the bottom of the panel.

Example — a button that shows a light and toggles it when pressed:

1. Drag **Entity (generic)** from the *Home Assistant* category onto a key.
2. On the **Appearance** tab, choose the entity, e.g. `light.living_room`.
3. Switch to the **Short Press** tab:
   - **Domain:** `light`
   - **Service:** `light.toggle`
   - **Entity:** `light.living_room` (yes, again — see the note below)
4. Click **Save configuration**. The button now shows the light's icon and state.
5. Press the key. The light toggles, and the button updates to show the new state.

> **Note:** The entity of an action is independent of the Appearance entity. If you leave it empty, the service is called **without a target**, which usually does nothing. Always select the entity in the action, or set `entity_id` in the service data.

Typical short press actions for common entity types:

| Entity | Domain | Service |
|---|---|---|
| Light | `light` | `light.toggle` |
| Switch / plug | `switch` | `switch.toggle` |
| Fan | `fan` | `fan.toggle` |
| Cover / blind | `cover` | `cover.toggle` |
| Media player | `media_player` | `media_player.media_play_pause` |
| Script | `script` | `script.turn_on` |
| Scene | `scene` | `scene.turn_on` |
| Automation | `automation` | `automation.trigger` |
| Input boolean | `input_boolean` | `input_boolean.toggle` |
| Anything with on/off | `homeassistant` | `homeassistant.toggle` |

## Which Action Should I Use?

The plugin offers two actions in the Stream Deck app:

| | **Entity (generic)** | **Entity (custom icons)** |
|---|---|---|
| Button image | Rendered by the plugin: icon, color, and labels change with the entity's state | Two images *you* provide in the Stream Deck app: one for "off", one for "on" |
| Custom labels, icon source, layout, background, theme | ✅ | ❌ (only the title is shown) |
| Stream Deck + dials | ✅ | ❌ keys only |
| Use it when… | You want the plugin to draw the button (recommended for most users) | You want your own artwork, e.g. a picture of the actual lamp |

**Entity (custom icons)** switches between the two Stream Deck states of the key: state 2 when the entity is *active* (e.g. `on`, `open`, `playing`, `home`, see [active-states.yml](public/config/active-states.yml)), state 1 otherwise. To set your images, select the key in the Stream Deck app, switch between state 1 and state 2 with the state selector above the title field, and set an image for each.

Both actions are configured in the same way: choose an entity for the display, then configure the actions.

## Button Configuration

Once connected, the Property Inspector shows one tab for the appearance and one tab per trigger:

| Tab | Available on |
|---|---|
| **Appearance** | keys and dials |
| **Short Press** / **Long Press** | keys and dials (pressing the dial) |
| **Screen Tap** / **Rotation** | Stream Deck + dials only |

A dot on a trigger tab shows that an action is configured for it. Remember to click **Save configuration** after making changes.

### Appearance Tab

#### Entity

A searchable list of all entities from your Home Assistant installation. Each entry shows the friendly name, the domain, and the entity ID; hover an entry to see both in full.

Type to filter: every word you enter must appear in the name or the entity ID, in any order — `kitchen light 2` finds `light.kitchen_light_2`. After selecting, the entity ID is shown below the field, so entities with the same name can be told apart.

The selected entity determines which state is displayed on the button. It does **not** affect what the button does when pressed — that is configured on the trigger tabs.

#### Icon Source

Controls which icon is shown on the button:

| Option | Behaviour |
|---|---|
| **Plugin** | Uses the plugin's built-in icon for the entity's domain/class/state. Falls back to the HA entity icon if the plugin has none. |
| **Home Assistant** | Uses the icon configured on the HA entity. Falls back to the plugin icon. |
| **Hide** | No icon is shown. |

With the [Custom Icons](https://github.com/thomasloven/hass-custom_icons) integration installed, identifiers such as `fa6-solid:shield` and `local:my-icon` are supported. Icons are cached and fall back to the plugin icon when unavailable. Custom SVGs can use `currentColor` to inherit the entity color; explicit colors are preserved.

#### Icon Layout

Only shown when an icon is displayed:

| Option | Layout |
|---|---|
| **Standard** | Icon at the top, up to 2 label lines below |
| **Bottom** | Icon at the bottom, up to 2 label lines above |
| **Full** | Icon fills the whole button, up to 4 label lines on top of it (with an outline for readability) |

Without an icon, the full button is used for up to 4 label lines.

#### Button Background

| Option | Behaviour |
|---|---|
| **None** | Uses the background defined by the theme; transparent if the theme defines none. |
| **Solid** | A single color. |
| **Gradient** | A radial gradient from the *Center* color to the *Edge* color. |

If the entity has an `entity_picture` attribute (e.g. album art of a media player), the picture is used as the background, darkened slightly so icon and labels stay readable.

#### Visual Service Indicators *(keys only)*

When enabled, a marker in the top-right corner shows which actions are configured: **green** for a short press action, **blue** when a long press action is configured as well.

#### Custom Title

Override the button's main title with a [Nunjucks template](https://mozilla.github.io/nunjucks/templating.html).

> **Important:** You must also **clear the title field** in the main Stream Deck window for this template to take effect. If the Stream Deck title field is non-empty it takes precedence.

Example templates:

```
{{friendly_name}}
{{state}}°C
{{media_title}} — {{media_artist}}
```

The list of available variables for the selected entity is shown below the input field (click *Available variables* to expand). See also [Template Variables](#template-variables).

#### Custom Labels

Text lines rendered inside the button image itself (independent of the Stream Deck title). Enter one line per text row; they replace the labels defined by the theme.

- **Standard** and **Bottom** layout show up to 2 lines; **Full** layout (or no icon) shows up to 4.
- Blank lines at the start are skipped in the 2-line layouts, so labels written for older versions (lines 1–2 left blank) still end up below the icon.
- Supports the same [Nunjucks templates](https://mozilla.github.io/nunjucks/templating.html) as Custom Title.

#### Label Font Size

Slider for the font size of the labels (12–72 px). Click **reset** to go back to the default.

### Trigger Tabs

#### Short Press / Long Press

Triggered by a normal press or a press held for more than 300 ms respectively. This applies to keys and to pressing a Stream Deck + dial. If no long press action is configured, a long press runs the short press action.

#### Screen Tap / Rotation *(Stream Deck + dials only)*

- **Screen Tap** — fires when the touchscreen panel above the dial is tapped.
- **Rotation** — fires as the dial is turned. Additional variables are available in the service data JSON (see below).

### Configuring a Service Call

The domain, service, and entity pickers work like the entity picker on the Appearance tab: multi-word search, and the selected service or entity ID is shown below the field.

Each trigger tab shares the same layout:

1. **Domain** — choose the HA service domain (e.g. `light`, `media_player`).
2. **Service** — choose the service within that domain (e.g. `light.turn_on`).
3. **Entity** — the target entity of the service call. This is **not** taken from the Appearance tab — if left blank, the service is called without a target (useful only for services that don't need one, or when you set `entity_id` in the service data).
4. **Service Data JSON** — optional JSON object passed with the service call.

#### Service Data JSON

Plain JSON example:

```json
{
  "brightness": 120,
  "rgb_color": [255, 0, 0]
}
```

The entity selected in the action is sent as the service target. To target multiple entities at once, leave the entity empty and set `entity_id` in the JSON instead:

```json
{
  "entity_id": [
    "switch.kitchen_plug",
    "switch.living_room_plug"
  ]
}
```

When a service is selected, any **required fields** are auto-inserted into the JSON. You can also click the **+** button next to any optional field to insert it individually.

#### Jinja2 Templates in Service Data

You can use [Jinja2 templates](https://www.home-assistant.io/docs/configuration/templating/) to compute dynamic values server-side in Home Assistant. Since the plugin renders the service data with Nunjucks first, wrap Jinja2 expressions in `{% raw %}` / `{% endraw %}` tags so they are passed through to HA unchanged:

```json
{
  "temperature": "{% raw %}{{ state_attr('climate.office','temperature') + 0.5 }}{% endraw %}"
}
```

#### Rotation Variables *(Stream Deck + dials only)*

The following Nunjucks variables are available inside the **Rotation** service data JSON:

| Variable | Description |
|---|---|
| `{{ticks}}` | Number of ticks rotated since the last call (after the tick multiplier). Negative = left, positive = right. |
| `{{rotationPercent}}` | Rotation position as a percentage (0–100). Each tick changes it by 1 (times the tick multiplier). |
| `{{rotationAbsolute}}` | Rotation position as an absolute value (0–255). |

Example — set a light's brightness from the dial position:

```json
{
  "brightness_pct": {{rotationPercent}}
}
```

**Tick multiplier** — scales each physical tick before it is added to the running total. Range: 0.1–10.

**Tick bucket size** — aggregates ticks for the specified duration (ms, default 300) before firing a single service call. Useful for avoiding too many rapid calls when spinning the dial quickly.

**Optimistic update** — shows the new value on the dial immediately while turning, without waiting for Home Assistant to confirm it (off by default). If it is not confirmed within 5 seconds, the dial returns to the reported value. Works for light brightness, cover position, and media player volume when the rotation targets the displayed entity, but not for values calculated by Home Assistant (`{% raw %}`). With the built-in theme, covers and media players show the percentage only until it is confirmed. If `rotationPercent` or `rotationAbsolute` is used directly, without further calculation, the dial also continues from the entity's current value.

## Special Services

### `streamdeck.open_url`

A built-in plugin service (not a Home Assistant service) that opens a URL in the default browser or application when the action fires.

Configure it exactly like a HA service call: select domain **streamdeck**, service **open_url**, and provide the URL in the service data:

```json
{
  "url": "https://my-homeassistant.local/lovelace/0"
}
```

Any URL scheme registered with the OS works (e.g. `http://`, `https://`, custom app schemes).

## Display Themes & Customization

The visual appearance of every button (icon, color, background, label templates) is driven by a YAML configuration file. The plugin ships with a built-in theme that is updated with each plugin release. You can replace it with your own.

### Custom Theme

To use your own theme, paste a URL into the **Custom theme URL** field in Global Settings. The file must be accessible by the Stream Deck application (local `file://` paths such as `file://c:/custom.yml`, or a web server).

The [default-display-config.yml](https://raw.githubusercontent.com/cgiesche/streamdeck-homeassistant/legacy-3.5.x/public/config/default-display-config.yml) is a good starting point; the comment at its top documents the format. It supports:

- Global defaults (`_color`, `_labelTemplates`) and per-state defaults (`_states`, e.g. `unavailable`)
- Per-domain `icon`, `color`, `backgroundColor`, `backgroundColorEnd` (radial gradient), and `labelTemplates`
- Per-domain-class overrides (e.g. `binary_sensor` → `plug`)
- Per-state overrides (e.g. `light` → `on`)
- Nunjucks templates in `color`, `icon`, and `labelTemplates` fields
- Icons from [Material Design Icons](https://pictogrammers.com/library/mdi/) (`mdi:lightbulb`) and Hue icons (`hue:…`)
- `feedback` + `feedbackLayout` for the Stream Deck + touchscreen indicator bar

More specific entries win: default < state < domain < domain + state < domain + class < domain + class + state.

## Template Variables

All Nunjucks template fields (Custom Title, Custom Labels, and theme `labelTemplates`) have access to the following variables based on the selected entity's current state:

| Variable | Description |
|---|---|
| `{{state}}` | The main state string (e.g. `on`, `off`, `12.4`) |
| `{{unit_of_measurement}}` | Unit string for sensor entities (e.g. `°C`, `%`, `W`) |
| `{{friendly_name}}` | Human-readable entity name from HA |
| `{{last_changed}}` / `{{last_updated}}` | Time of the last state change / update, formatted in your local time |
| `{{<attribute>}}` | Any entity attribute (e.g. `{{brightness}}`, `{{media_title}}`) |

The full list of available variables for the currently selected entity is shown in the *Available variables* expander in the Appearance tab.

## Troubleshooting

**The entity list is empty / the tabs don't appear.**
The plugin isn't connected. Check the server URL (including `http://` or `https://` and the port) and the access token, then click **Save and connect**. Connection errors are shown above the button.

**Pressing the button does nothing.**
Check that a service is selected on the *Short Press* tab, that the **Entity** of the action is set (it is not taken from the Appearance tab), and that you clicked **Save configuration**.

**A yellow warning triangle appears on the button.**
The service call failed or the connection to Home Assistant was lost. Common causes: the token does not belong to an admin user, the service data is not valid JSON, or a template in it could not be rendered.

**My custom title is not shown.**
Clear the title field in the main Stream Deck window — a non-empty Stream Deck title takes precedence.

**Reporting a bug**
Click **Copy debug info** at the bottom of the Property Inspector and paste the result into your [GitHub issue](https://github.com/cgiesche/streamdeck-homeassistant/issues). It contains version and connection information; the access token is redacted.

## Development

Requirements: Node.js and npm.

```bash
npm install
npm run build       # production build into build/de.perdoctus.streamdeck.homeassistant.sdPlugin
npm run build-dev   # development build with sourcemaps
npm run lint        # lint and auto-fix
npm test            # unit tests (vitest)
npm run bundle      # create a distributable .streamDeckPlugin (requires the Elgato CLI)
```

To try a build, copy (or link) `build/de.perdoctus.streamdeck.homeassistant.sdPlugin` into the Stream Deck plugins folder and restart the Stream Deck software:

- Windows: `%APPDATA%\Elgato\StreamDeck\Plugins\`
- macOS: `~/Library/Application Support/com.elgato.StreamDeck/Plugins/`

Active development happens on the `legacy-3.5.x` branch; please open pull requests against it.

There is also an interactive editor for display themes (`npm run build-editor`, entry point `editor.html`) that lets you edit a theme with a live preview and export it as YAML.

---

## Happy? Consider buying me a coffee :)

[![Donate via PayPal](https://www.paypalobjects.com/en_US/i/btn/btn_donate_SM.gif)](https://www.paypal.com/donate?hosted_button_id=3UKRJEJVWV9H4)
