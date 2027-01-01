// Turns alerts on and off for this device. A browser or home screen app uses its own web push; the
// Android app does the same work in native code (mobile/native/Alerts.java) and answers through HQAlerts.
// state() is one of: on, off, blocked (the phone refuses), install (iPhone: needs the home screen app),
// update (an older Android app) or none.

const ua = navigator.userAgent;
const app = /VentureHQApp/.test(ua), apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const native = app && window.HQAlerts;
const web = !app && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const soon = (p, ms, text) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(text)), ms))]);
const SLOW = 'The phone did not answer. Check your internet and try again';

// The app answers each question once, in order.
let line = Promise.resolve();
const app_ = (ask, ms) => (line = line.catch(() => {}).then(() => soon(new Promise((done) => { native.onmessage = (e) => done(JSON.parse(e.data)); native.postMessage(JSON.stringify(ask)); }), ms, SLOW)));
const plain = (sub) => { const j = sub.toJSON(); return { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }; };
const sameKey = (sub, key) => { const k = sub.options && sub.options.applicationServerKey; if (!k) return true; const a = new Uint8Array(k), b = bytes(key); return a.length === b.length && a.every((x, i) => x === b[i]); };

export async function state(key) {
  if (native) { const r = await app_({ do: 'state', key }, 20000); return r.sub ? { is: 'on', sub: r.sub } : { is: r.is }; }
  if (app) return { is: apple ? 'install' : 'update' };
  if (!web) return { is: apple ? 'install' : 'none' };
  if (Notification.permission === 'denied') return { is: 'blocked' };
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = reg && Notification.permission === 'granted' && await reg.pushManager.getSubscription();
  return sub && sameKey(sub, key) ? { is: 'on', sub: plain(sub) } : { is: 'off' };
}

// Must be called from a tap: phones show their question only then.
export async function on(key) {
  if (native) { const r = await app_({ do: 'on', key }, 120000); if (r.sub) return r.sub; throw new Error(WHY[r.is] || WHY.failed); }
  if (await Notification.requestPermission() !== 'granted') throw new Error(WHY.blocked);
  try {
    await navigator.serviceWorker.register('/sw.js');
    const reg = await soon(navigator.serviceWorker.ready, 20000, SLOW), old = await reg.pushManager.getSubscription();
    if (old && !sameKey(old, key)) await old.unsubscribe();
    return plain(await soon(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }), 60000, SLOW));
  } catch (e) { throw new Error(e.message === SLOW ? SLOW : WHY.failed); }
}
export async function off() {
  if (native) return void await app_({ do: 'off' }, 20000);
  if (!web) return;
  const reg = await navigator.serviceWorker.getRegistration('/'), sub = reg && await reg.pushManager.getSubscription();
  if (sub) await sub.unsubscribe();
}

export const WHY = {
  blocked: app ? 'Alerts are blocked for Venture HQ. Open the phone Settings, Apps, Venture HQ, Notifications, and allow them' : 'Alerts are blocked for HQ on this device. Allow notifications for HQ in the settings of this phone or browser, then try again',
  failed: 'This device could not connect to its alert service. Try again in a minute',
  none: native ? 'This phone has no Google Play services, which alerts need.' : 'This browser cannot show alerts. Use the app, or Chrome, Edge, Firefox or Safari.',
  install: app ? 'Apple allows alerts in this kind of app only with a paid developer account. Open HQ in Safari, tap Share, then Add to Home Screen, and turn alerts on there.'
    : navigator.standalone ? 'This install cannot show alerts. Update to iOS 16.4 or later. If it still says this, open HQ in Safari, tap Share, then Add to Home Screen, and use that icon.'
      : 'On an iPhone or iPad, alerts work from the home screen icon. Put HQ on the home screen, open it there and turn alerts on.',
  update: 'This version of the app is too old for alerts. Install the new one. If Android refuses, remove the old app first.'
};
