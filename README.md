# SendByPhone

Send messages, links, photos, and videos between your phone and computer without
email or an account. Open the site on your computer, scan its QR code with your
phone, and chat. Messages and media are transferred peer-to-peer and are not
stored by the app.

## Website

The published website is available at <https://osamah277.github.io/sendbyphone/>.
Open it on your computer, then scan the QR code with your phone.

## Run locally

```sh
npm install
npm run dev
```

The deployment workflow publishes the site to GitHub Pages whenever a change
is pushed to `main`.

If the QR code does not scan, open the site on your phone and type the short
8-character code shown on your computer. The room connection uses PeerJS's
public signaling service; messages and media are sent directly between devices
over WebRTC.