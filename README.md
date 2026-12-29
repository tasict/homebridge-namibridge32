# homebridge-namibridge32

A [Homebridge](https://homebridge.io) plugin for
[NamiBridge32](https://github.com/ctsite/NamiBridge32), the Zigbee and
Bluetooth bridge for the ESP32. It brings the devices of your bridges into
Apple Home and talks to the bridges directly: no MQTT server, no topics to type.

- **Finds your bridges by itself.** Open the settings of the plugin, choose the
  bridges you want, save. The devices come along with their names.
- **As many bridges as you have.** A device that moves from one bridge to
  another stays the same accessory in Apple Home.
- **Little traffic.** The plugin asks a bridge only for what changed since the
  last time, over a connection that stays open.
- **Honest.** A device that can't be reached shows *No Response* instead of a
  state from yesterday, and a command that can't be delivered is dropped rather
  than carried out minutes later.

## What you need

- Homebridge 1.8 or later, or 2.x, with Node.js 22.12, 24 or 26
- A NamiBridge32 with firmware 0.12.0 or later that is set up

With firmware that offers it (`devices_wait` among the `features` of
`/api/info`), the bridge tells the plugin at once when something happens.
Without it the plugin asks once a second, so a change or a pressed button can
take up to a second to arrive.

## Setting it up

Install *homebridge-namibridge32* in the Homebridge UI and open its settings.
The page looks for bridges on your network. If yours isn't found, for example
because it is in another subnet, enter its address. If the bridge has a
password, the page asks for it.

Restart Homebridge after saving.

## What the devices become

| Device | In Apple Home |
| --- | --- |
| Wall switch, relay | A switch for each key. It can be a light, an outlet or a fan instead |
| Plug that measures power | An outlet |
| Lamp | A light with brightness, white and colour as far as it can, and Adaptive Lighting |
| Curtain, blind | A window covering |
| Remote, button | A button accessory with single, double and long press |
| Temperature, humidity, contact, motion, presence, water, smoke, CO, CO₂, light | A sensor; several readings of a device are one accessory, or one each |
| Battery | Level and a warning below 20 % |

If the bridge knows which key of a wall switch powers a lamp, and the lamp is
the only one on it, both together are one light.

## Settings by hand

The settings page writes these for you. Only what differs from the defaults has
to be there.

```json
{
  "platform": "NamiBridge32",
  "bridges": [
    { "id": "7F3A", "host": "192.0.2.10", "name": "Upstairs", "password": "…" }
  ],
  "accessories": [
    { "id": "00124B0001020304/1", "show": "light", "name": "Hall light" },
    { "id": "00124B0001020304/2", "hide": true }
  ],
  "devices": [{ "id": "00124B0005060708", "split": true }]
}
```

`bridges`

| Key | |
| --- | --- |
| `id` | The four digits in the bridge's name. They stay when its address changes, and the plugin looks for them when the address no longer answers |
| `host` | IP address or hostname |
| `name` | For the log |
| `password` | The password of the bridge's page, if it has one |

`addNew`: with `false`, only what `accessories` lists gets into Apple Home.

`history`: with `true`, temperature and humidity are kept for the
[Eve app](https://www.evehome.com/eve-app), an entry every ten minutes for four
weeks. Eve shows them as a graph; Apple's Home app has no history. While a
sensor can't be reached nothing is written down, so the graph has a gap there.

`accessories`

| Key | |
| --- | --- |
| `id` | `<address>/<endpoint>` of a key, plug, lamp or curtain; `<address>` of a sensor or remote |
| `name` | Instead of the name on the bridge |
| `show` | `light`, `switch`, `outlet` or `fan` for a switch; `motion` or `occupancy` for a motion sensor |
| `hide` | `true` leaves it out. `false` brings back a key that a lamp has taken over |
| `power` | `<address>/<endpoint>` of the key that switches this lamp |
| `dark` | For a motion or presence sensor that also measures light: it tells of somebody only while it is dark. `true`, or the limit in lux; `true` is 10 lux, or what the sensor itself calls dark |
| `white` | `[153, 500]`: the coldest and warmest white of the lamp, in mired |
| `colour` | `false` for a lamp that says it can do colours and can't |
| `uuid` | The HomeKit UUID to use, to take the place of an accessory of another plugin |

`devices`: `split` makes an accessory of each reading or key.

**Automations and scenes hang on the kind of an accessory.** Changing `show` or
`split`, or hiding an accessory, removes it from them. Changing names doesn't.

## Good to know

- The accessories are there when Homebridge starts, even if a bridge is away.
  What the devices are is kept in `namibridge32/` in the Homebridge storage.
- A device you remove from a bridge stays in Apple Home for a week, without
  response, and goes at the next start after that. If it comes back earlier,
  its room and automations are still there.
- With `dark`, a sensor tells of somebody 1.2 seconds after they came in. That
  is to give its light reading, which comes in a message of its own, time to
  arrive; one that takes longer counts from then on. It says *nobody* as soon
  as it gets bright, also by the lamp an automation has turned on. As long as
  the light isn't known, after a restart of the bridge for example, it doesn't
  respond while somebody is there.
- A bridge that is away for less than two minutes, for an update for example,
  isn't reported as away.

## Development

```
npm install
npm run build        # the plugin, into dist/
npm run build:ui     # the settings page, into homebridge-ui/public/
npm run dev:ui       # the settings page in a browser, with made-up bridges
npm run lint
npm test             # one file: npx vitest run test/things.test.ts
```

`src/model/` decides what a device becomes. It is shared by the plugin and the
settings page. `src/bridge/` talks to the bridges, `src/hap/` to HomeKit, and
`src/platform.ts` connects the two.

## Licence

[Apache-2.0](LICENSE)
