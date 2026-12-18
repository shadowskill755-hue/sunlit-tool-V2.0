# Sunlit Bot Host (`sunlit-bot-host`)

Everything required to host **Sunlit Bot** (real WhatsApp Pairing/QR via Baileys, Gemini AI Group Control, all 51 commands, `𝒂𝒃𝒄 𝑨𝑩𝑪` bold-italic replies, 3 AI voices, `.customize`, anti-link/anti-spam/anti-tag shields, topic stickers, and `https://sunlit-tool.shadowskill755.workers.dev` watermark) on **Pterodactyl / Silly Development / Render / Railway / VPS**.

## 1. Upload & Start on Pterodactyl / Silly Development
1. Zip the **contents** of this `sunlit-bot-host` folder (so `index.js` and `package.json` are at the root) and extract them into your Node.js server.
2. Set the startup file to **`index.js`**.
3. Add environment variable **`GEMINI_API_KEY`** with your key from `https://aistudio.google.com/apikey`.
4. Run `npm install`, then start the server (`node index.js`).

## 2. Connecting to `https://sunlit-tool.shadowskill755.workers.dev` Without Buying a Domain
Because Pterodactyl panels only give a plain `http://IP:PORT` address, `index.js` automatically opens a **free Cloudflare Quick Tunnel** (`https://....trycloudflare.com`) when `AUTO_TUNNEL=true` (enabled by default).

Watch your Pterodactyl console after startup—it will print a 1-click link like:
`https://sunlit-tool.shadowskill755.workers.dev/?bot=https://xxxx-xxxx.trycloudflare.com`

- **Fastest way:** Tap that printed link (or paste the `https://....trycloudflare.com` address into **Pair Bot → Connect Bot Server** on the website). No Cloudflare rebuild needed!
- **Optional all-in-one hosting:** If you also run `npm run build` in the main project and copy the `dist/` folder into `sunlit-bot-host/dist/`, this bot server will also serve the full website itself on that same tunnel URL.
