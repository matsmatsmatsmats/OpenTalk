# Opentalk

**[Live Website — opentalk.ai.studio](https://opentalk.ai.studio)**

A modern, minimalist black-and-white real-time chat and calling web application for both registered users and guests. Opentalk combines a public group chat, 1-on-1 direct messages, custom group chats, WebRTC voice and video calls with screen sharing, voice notes, custom stickers, AI image generation, emoji reactions, and rich file previews — with automatic region-based English and Dutch language support.

---

## Demo

<video src="https://cdn.jsdelivr.net/gh/matsmatsmatsmats/OpenTalk@main/public/assets/aistudio/opentalk-demo.mp4" poster="./public/assets/aistudio/opentalk-demo-poster.jpg" controls preload="metadata" width="100%">
  <a href="https://cdn.jsdelivr.net/gh/matsmatsmatsmats/OpenTalk@main/public/assets/aistudio/opentalk-demo.mp4">
    <img src="./public/assets/aistudio/opentalk-demo-poster.jpg" alt="Watch the Opentalk demo video (1080p with sound)" width="100%" />
  </a>
</video>

[Play `opentalk-demo.mp4` (1080p, stereo sound, 2.9 MB)](https://cdn.jsdelivr.net/gh/matsmatsmatsmats/OpenTalk@main/public/assets/aistudio/opentalk-demo.mp4)

---

## Screenshots

| View | Screenshot |
| --- | --- |
| **Sign-in & Guest Entry** | ![Sign-in screen](./public/assets/aistudio/Schermafbeelding_2026-12-30_021259_6a5f51c6.png) |
| **Main Chat Interface** | ![Main chat view](./public/assets/aistudio/Schermafbeelding_2026-12-30_021351_73ed0035.png) |
| **Collapsed Sidebar View** | ![Collapsed sidebar view](./public/assets/aistudio/Schermafbeelding_2026-12-30_021430_62b68e6f.png) |
| **Emoji Message Reactions** | ![Emoji message reactions](./public/assets/aistudio/Schermafbeelding_2026-12-30_021601_a228ff3d.png) |
| **Mobile View & Emoji Stickers** | ![Mobile layout and emoji stickers](./public/assets/aistudio/Schermafbeelding_2026-12-30_022820_a43c92c4.png) |
| **Active Video Call & Screen Sharing** | ![Active video call](./public/assets/aistudio/Schermafbeelding_2026-12-30_021657_5348d634.png) |
| **Sticker Maker** | ![Sticker maker](./public/assets/aistudio/Schermafbeelding_2026-12-30_021750_87b0dad8.png) |
| **AI Image Generator** | ![AI image generator](./public/assets/aistudio/Schermafbeelding_2026-12-30_021852_41f61972.png) |
| **Lightbox Media Viewer** | ![Lightbox media viewer](./public/assets/aistudio/Schermafbeelding_2026-12-30_021958_11ce15e8.png) |
| **Profile & Account Settings** | ![Profile and account settings](./public/assets/aistudio/Schermafbeelding_2026-12-30_022032_77f29f22.png) |

---

## Features

### Chat & Messaging
- **Public Group Chat, DMs & Custom Groups:** Seamlessly switch between the public group chat, private 1-on-1 conversations, and custom group chats with configurable group names and avatars.
- **Guest Mode:** Join instantly without creating an account (with configurable daily limits for messages and call duration), including full access to the emoji picker via the `+` menu.
- **Emojis & Direct Reactions:**
  - Open **Emojis** from the `+` menu to pick from 5 quick emojis or open the full searchable emoji catalog.
  - Messages containing only emojis are automatically displayed larger with a transparent background, like lightweight stickers.
  - React directly to any message (text, photo, video, voice note, or sticker) via left-click or the quick reaction bar.
- **Quiet Public Group Defaults:** Notifications, unread badges, and call alerts for the public group chat are muted by default and can be enabled anytime in Settings.
- **Collapsible Sidebar:** Toggle the conversations sidebar open or closed on desktop; your preference is remembered automatically.
- **Rich Message Controls:** Edit or delete your own messages, reply to specific messages, jump to unread items, see typing indicators and online presence, and use optional AI reply suggestions when enabled.
- **Fallback-Safe Message Rendering:** Empty or legacy messages render safely without breaking the chat layout.

### Voice, Video Calling & Screen Sharing
- **WebRTC Calls (up to 100 participants):** Real-time voice calls, video calls, and screen sharing for both 1-on-1 conversations and group chats.
- **Flexible Call Controls:** Answer or **Decline** calls directly from the incoming call popup, the top call banner, or the in-chat call message card.
- **Smart Scroll-Aware Call Banner:** The top call banner hides automatically while the active call message bubble is visible in the viewport and reappears as soon as you scroll away.
- **In-Call Extras:** Virtual backgrounds, voice effects, soundboard clips, in-call sticker reactions, active-speaker detection, and correctly unmirrored local video preview.
- **Connection Resilience:** Automatic renegotiation, ICE restarts with backoff, and seamless participant recovery.

### Media, Voice Notes, Stickers & File Viewers
- **Voice Notes:** Record voice messages with a live waveform and play them inline. Server-side FFmpeg automatically transcodes formats such as `.weba`, `.ogg`, and `.opus` to universal M4A/AAC (`?format=m4a`) so voice notes play reliably across browsers (including Safari and iOS).
- **Multi-Format File Sharing & Built-in Viewers:** Share and inspect images, videos, PDFs/documents, spreadsheets, Markdown/code/JSON, archives, fonts, 3D models (`.obj`, `.stl`, `.glb`, `.gltf`), and hex/binary files with a full-screen lightbox and optional data-saver mode (`saver=1`).
- **Custom Sticker Maker:** Create stickers with automatic background removal, save stickers from chat messages, and manage your personal sticker library.
- **AI Image Generator:** Generate images directly from the chat composer or sticker maker using server-side integrations.

### Language & Region Support (English / Dutch)
- **Automatic Region Detection:** Defaults to **Dutch** (`nl`) for visitors in the Netherlands (detected via `GET /api/locale` geo headers, `Europe/Amsterdam` timezone, or `nl-NL` browser locale) and **English** (`en`) everywhere else in the world.
- **Manual Language Switcher:** Switch between **English** and **Nederlands** anytime from the sign-in screen or inside **Settings**; your choice is saved in `localStorage` (`opentalk_language`).
- **Full Localization:** Covers the entire UI, modals, settings, tooltips, date/time formatting, notifications, file viewers, audio/video effects, emoji categories/search, server error messages, and built-in Privacy Policy / Terms of Service documents.

### Accounts, Security & Moderation
- **Account Authentication:** Register and sign in with username, email verification code, and password, sign in with Google (via Firebase Auth), or continue as a guest.
- **Session & Password Security:** Passwords are hashed with `scrypt` and unique salts; session tokens are stored as SHA-256 hashes inside `HttpOnly` cookies; state-changing routes enforce origin checks and rate limiting.
- **Plain-Text Storage & Firestore Backup:** Chat messages, moderation reports, and unblock requests are stored as plain text on the server (`data/`) without at-rest message encryption. Verified accounts can back up and restore plain-text chat history through Firebase Firestore, protected by strict per-user security rules in `firestore.rules`.
- **Moderation & Safety Tools:** Block users (freezing direct messages between both parties), submit reports, request account reactivation if suspended, and manage verified badges, reports, and accounts from the built-in admin panel.
- **Legal Documents:** Built-in Privacy Policy and Terms of Service available in both English and Dutch directly from the sign-in screen.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Lucide React, DOMPurify, Three.js, Marked, Mammoth, JSZip
- **Backend:** Node.js, Express, WebSockets (`ws`), Multer, Nodemailer
- **Authentication & Backup:** Firebase Auth & Firestore (`firebase`, `firebase-admin`)
- **Media Processing:** FFmpeg / FFprobe (optional, recommended for data-saver compression and universal M4A voice-note fallback)
- **AI Integrations:** Google Gemini API (`@google/genai`), Cloudflare Workers AI (FLUX)

---

## Prerequisites

- **Node.js** 20 or newer (recommended)
- **npm** (or Bun)
- **FFmpeg & FFprobe** *(optional, strongly recommended)* for media compression and automatic M4A transcoding of voice messages on browsers without native WebM/Ogg support.
- **Firebase Configuration** (`firebase-applet-config.json` and `firestore.rules`) if using Google sign-in and Firestore chat backups.

---

## Getting Started

1. **Clone the repository and install dependencies**
   ```bash
   git clone <repository-url>
   cd <project-directory>
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and fill in the optional variables you need:
   ```bash
   cp .env.example .env
   ```
   See the [Environment Variables](#environment-variables) table below for details.

3. **Start the development server**
   ```bash
   npm run dev
   ```
   The web app and WebSocket server listen on `http://localhost:3000` by default.

4. **Type-check, build, and run in production**
   ```bash
   npm run lint
   npm run build
   npm start
   ```

---

## Environment Variables

All optional integrations degrade gracefully when omitted.

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | Optional | Server port (defaults to `3000`). |
| `NODE_ENV` | Optional | Set to `production` to serve the built frontend from `dist/` and enable production cookie settings. |
| `EMAIL_CODE_SECRET` | Optional | Secret used to sign email verification codes (if omitted, one is auto-generated and saved in `data/auth-secret.key`). |
| `GEMINI_API_KEY` | Optional | Server-side API key for Gemini features such as reply suggestions. |
| `CLOUDFLARE_ACCOUNT_ID` | Optional | Cloudflare Account ID for FLUX AI image generation. |
| `CLOUDFLARE_API_TOKEN` | Optional | Cloudflare API token for FLUX AI image generation. |
| `RESEND_API_KEY` | Optional | API key for sending email verification codes via Resend. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional | SMTP configuration for sending verification emails. |

> Never commit `.env`, `data/`, `uploads/`, or any API keys or secrets to version control.

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts the Express + Vite + WebSocket development server (`tsx server.ts`). |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`). |
| `npm run build` | Builds the production frontend bundle into `dist/`. |
| `npm start` | Starts the server with Node (`node server.ts`). |
| `npm run clean` | Removes `dist/` and generated build artifacts. |

---

## Project Structure

```text
├── server.ts                    # Express API, WebSocket signaling/chat, uploads, locale endpoint & FFmpeg transcoding
├── cloudflareFluxGenerator.ts   # Server-side AI image generation (Cloudflare Workers AI)
├── firebase-blueprint.json      # Firestore backup schema
├── firestore.rules              # Firestore security rules
├── security_spec.md             # Security invariants for Firestore backup
├── index.html                   # HTML entry point and metadata
├── public/                      # Static public assets
└── src/
    ├── App.tsx                  # Root application layout and state wiring
    ├── firebase.ts              # Firebase client initialization
    ├── types.ts                 # Shared TypeScript interfaces and types
    ├── i18n/                    # NL/EN language provider, region detection, and server message translator
    ├── components/              # UI components (Header, ChatsSidebar, MessageList, Composer, CallOverlay, Modals)
    │   └── visualizers/         # Built-in file viewers (3D, Audio, Code, Document, Font, Hex/Image, Spreadsheet, Archive)
    ├── hooks/                   # Custom React hooks (useTalkChat, useCallManager)
    └── utils/                   # Helpers (emojis, audio waveform/effects, virtual backgrounds, sticker cutout, Firestore backup)
```

---

## Storage & Production Notes

The server stores account data, chat messages, moderation records, and uploaded media under `data/` and `uploads/`. When deploying (e.g., via Docker or a cloud VM):
- Mount `data/` and `uploads/` on a **persistent volume** so messages and uploads survive restarts.
- Configure `firebase-applet-config.json` and deploy `firestore.rules` if you want Google sign-in and per-user Firestore backups.
- Install `ffmpeg` and `ffprobe` in the container/host environment to enable data-saver media optimization and universal M4A voice-note playback.

---

## Security Notes

- Passwords are stored exclusively as salted `scrypt` hashes.
- Session tokens are hashed with SHA-256 on the server and sent via `HttpOnly` cookies.
- Messages, reports, unblock requests, and Firestore backups are **not** encrypted with application-level message encryption (they are stored as plain text; transport security relies on HTTPS/WSS in production).
- Firestore backup access is restricted strictly to the authenticated, email-verified owner of each `/users/{userId}` path via `firestore.rules`.

---

## License

This repository is private and intended for personal/self-hosted use unless you add an open-source license of your choice.

*this repository was made with the help of AI.
