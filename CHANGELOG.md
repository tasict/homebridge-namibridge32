# Changelog

## Unreleased

### Added

- The accessories can be in Matter instead of HomeKit, all of them by one
  switch in the settings (beta). It needs Homebridge 2.5.1 or later. Sensors
  that measure CO₂ stay in HomeKit.

### Fixed

- The settings page couldn't turn anything off for good: what goes back to its
  default, such as the history for the Eve app, was on again after saving. The
  Homebridge UI keeps what a page only leaves out.
- A switch or lamp could jump back for a moment after a command, when the
  device told of something else before it had done what was asked.

## 0.1.4

### Fixed

- A leak, smoke or carbon monoxide alarm ended by itself when the bridge lost
  its power and the sensor then only told of its battery. Such a sensor shows
  *No Response* now until it says how it is.
- Homebridge stopped at its start when `accessories` or `devices` was no list,
  as after a mistake made by hand. The log now says so, and all accessories
  stay as they were.

## 0.1.3

### Fixed

- An accessory that is renamed says its new name in all places. Its details
  kept the old one.

## 0.1.2

### Added

- The accessories can be shown as a list, a line for each, instead of cards.
  The page remembers which.

### Changed

- The settings page shows how each device is now. Lamps were drawn as lit
  whether they were on or not.
- It lists every device of a bridge, with a tick for those in the Home app, and
  the name a device has on the bridge where the accessory is called otherwise.

### Fixed

- Leak, smoke and carbon monoxide sensors that report only an alarm showed
  *No Response* until the first one. As long as the bridge hears from them,
  they now show that all is well.
- The dots of the list of unsaved changes stood on its numbers.

## 0.1.1

### Fixed

- A bridge entered by its `.local` name: on a Mac every new connection to it
  took five seconds, long enough for a command to be dropped.

## 0.1.0

First version.
