// Runs while the settings page is open, started by the Homebridge UI.
import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';

import { find, read } from '../dist/settings-server.js';

class SettingsServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.onRequest('/bridges/find', () => find((bridge) => this.pushEvent('bridge-found', bridge)));
    this.onRequest('/bridges/read', (at) => read(this.homebridgeStoragePath, at));
    this.ready();
  }
}

new SettingsServer();
