// The apps show the live HQ, so a release of HQ reaches the phone without a new app.
// HQ_SERVER_URL points a test build at a local copy of HQ (test/run.sh).
module.exports = {
  appId: 'com.anchittandon.venturehq',
  appName: 'Venture HQ',
  webDir: 'www',
  server: {
    url: process.env.HQ_SERVER_URL || 'https://hq.anchit-tandon.com/',
    errorPath: 'index.html',
    cleartext: false
  },
  backgroundColor: '#14213D',
  appendUserAgent: 'VentureHQApp/1.0',
  loggingBehavior: 'none',
  android: { allowMixedContent: false },
  // The status and navigation bars are handled in native/MainActivity.java.
  plugins: { SystemBars: { insetsHandling: 'disable', style: 'DARK' } }
};
