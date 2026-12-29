import type { API } from 'homebridge';

import { PLATFORM_NAME, PLUGIN_NAME } from './model/settings.js';
import { NamiBridgePlatform } from './platform.js';

export default (api: API): void => {
  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, NamiBridgePlatform);
};
