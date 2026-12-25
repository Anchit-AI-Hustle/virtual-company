// The one-tap iPhone install, the same way The Third Eye does it: a configuration profile holding one
// web clip. Opened in Safari and installed from Settings, it puts HQ on the home screen as a full-screen
// app, with no App Store and no Apple Developer account. The UUIDs are fixed, so installing it again
// replaces the old one. The Third Eye also sets IgnoreManifestScope for its Google sign-in. HQ has no such
// sign-in, and without that setting a link to another site opens with a Done button that leads back to HQ.
const base64 = (bytes) => {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
};

export function profile(origin, icon) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadContent</key><array><dict>
<key>PayloadType</key><string>com.apple.webClip.managed</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>com.anchittandon.venturehq.install.webclip</string>
<key>PayloadUUID</key><string>5D0C8E63-7A41-4F0B-9E52-6B1D94C3A7F2</string>
<key>PayloadDisplayName</key><string>Venture HQ</string>
<key>URL</key><string>${origin}/</string>
<key>Label</key><string>Venture HQ</string>
<key>Icon</key><data>${base64(icon)}</data>
<key>FullScreen</key><true/>
<key>IsRemovable</key><true/>
<key>Precomposed</key><true/>
</dict></array>
<key>PayloadType</key><string>Configuration</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>com.anchittandon.venturehq.install</string>
<key>PayloadUUID</key><string>C2B7F915-38DE-4A6C-8D07-E94A5F1B2C60</string>
<key>PayloadDisplayName</key><string>Venture HQ app</string>
<key>PayloadDescription</key><string>Adds Venture HQ to your home screen as a full-screen app. It changes nothing else.</string>
<key>PayloadOrganization</key><string>Venture HQ</string>
<key>PayloadRemovalDisallowed</key><false/>
</dict></plist>
`;
}

export async function installProfile(env, origin) {
  const icon = await env.ASSETS.fetch(new Request(origin + '/get/icon-512.png'));
  if (!icon.ok) return new Response('The app icon is missing', { status: 502 });
  return new Response(profile(origin.replace('http:', 'https:'), new Uint8Array(await icon.arrayBuffer())), {
    headers: { 'content-type': 'application/x-apple-aspen-config', 'content-disposition': 'attachment; filename="venture-hq.mobileconfig"', 'x-content-type-options': 'nosniff' }
  });
}
