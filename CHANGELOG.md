# Changelog

## Unreleased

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
