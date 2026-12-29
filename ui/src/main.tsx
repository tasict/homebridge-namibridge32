// Where the page starts inside the Homebridge UI, which has put
// `window.homebridge` there before this runs.
import { render } from 'preact';

import { App } from './app.js';
import { realApi } from './real.js';
import './style.css';

const root = document.getElementById('nb32');
if (root) {
  if (window.homebridge) {
    render(<App api={realApi()} />, root);
  } else {
    root.textContent = 'This page works inside the plugin settings of the Homebridge UI.';
  }
}
