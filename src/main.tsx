import '@fontsource/unbounded/600.css';
import '@fontsource/unbounded/800.css';
import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/600.css';
import '@fontsource/nunito-sans/800.css';
import './styles.css';
import { App as CapApp } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { render } from 'preact';
import { listenForTaps, syncReminders, syncSoon } from './core/notify';
import { native, setHaptics } from './core/platform';
import { S, changed, init, logEvent, onDataChange } from './core/store';
import { App } from './ui/App';
import { openDailyFromOutside } from './ui/roundBus';
import { handleBack } from './ui/shared';

render(<App />, document.getElementById('app')!);

function applyLook() {
  const t = S.settings.theme;
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  setHaptics(S.settings.haptics);
}

onDataChange(() => { applyLook(); syncSoon(); });

init().then(() => {
  applyLook();
  logEvent('app_open', { native, version: __APP_VERSION__, ua: navigator.userAgent.slice(0, 120) });
  syncSoon();
});

if (native) {
  SystemBars.setStyle({ style: SystemBarsStyle.Dark }).catch(() => {});
  CapApp.addListener('appStateChange', ({ isActive }) => {
    logEvent(isActive ? 'app_resume' : 'app_pause');
    if (isActive) changed(); // refresh "due" counts and recall chances
    else syncReminders().catch(() => {});
  });
  CapApp.addListener('backButton', () => { if (!handleBack()) CapApp.minimizeApp(); });
  listenForTaps((kind) => { changed(); if (kind === 'daily3') setTimeout(openDailyFromOutside, 0); });
}
