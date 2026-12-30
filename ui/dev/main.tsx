// The page with a made-up Api, inside the frame of ui/index.html. What the
// address says after the `?` chooses the scenario, the language and the look.
import { render } from 'preact';

import { App } from '../src/app.js';
import { keepView } from '../src/prefs.js';
import '../src/style.css';
import { fakeApi, SCENARIOS, type FakeApi, type Scenario } from './fake.js';

declare global {
  interface Window {
    /** For looking at what the page handed to the Homebridge UI. */
    fake?: FakeApi;
  }
}

const params = new URLSearchParams(location.search);
const scenario = (SCENARIOS as readonly string[]).includes(params.get('s') ?? '') ? (params.get('s') as Scenario) : 'first';
const scheme = params.get('theme') === 'dark' ? 'dark' : 'light';

const api = fakeApi({
  scenario,
  scheme,
  language: params.get('lang') ?? 'zh-TW',
  fast: params.get('fast') === '1',
  oldUi: params.get('old') === '1',
  still: params.get('still') === '1',
});
window.fake = api;
const view = params.get('view');
if (view === 'cards' || view === 'list') {
  keepView(view);
}

// As the Homebridge UI does it: the frame is as tall as what is in it.
new ResizeObserver(() => parent.postMessage({ nb32Height: document.body.scrollHeight }, '*')).observe(document.body);
// The fake has no Save button to enable; the outer page shows one all the same.
const change = api.change.bind(api);
api.change = async (settings) => {
  parent.postMessage({ nb32Changed: true }, '*');
  return change(settings);
};
const close = api.close.bind(api);
api.close = () => {
  parent.postMessage({ nb32Closed: true }, '*');
  close();
};

render(<App api={api} />, document.getElementById('nb32')!);
