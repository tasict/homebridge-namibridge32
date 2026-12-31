// Runs while the settings page is open, started by the Homebridge UI.
import process from 'node:process';

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';

import { closeAll, find, matter, news, read } from '../dist/settings-server.js';

class SettingsServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.onRequest('/bridges/find', () => find((bridge) => this.pushEvent('bridge-found', bridge)));
    this.onRequest('/bridges/read', (at) => read(this.homebridgeStoragePath, at));
    this.onRequest('/bridges/news', (at) => news(at));
    this.onRequest('/matter', () => matter(this.homebridgeStoragePath, this.homebridgeConfigPath));
    process.once('SIGTERM', () => void closeAll().finally(() => process.exit(0)));
    this.ready();
  }
}

new SettingsServer();
