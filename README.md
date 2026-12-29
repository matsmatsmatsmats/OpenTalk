# Opentalk

A modern, minimalist black-and-white real-time chat and calling web application built for both registered users and guests. Opentalk supports a public group chat, 1-on-1 direct messages, custom groups, voice and video calls with screen sharing, voice messages, custom stickers, emoji reactions, AI image generation, rich in-app file viewers, and encrypted storage with Firestore cloud backups.

![Main chat interface](./screenshots/chat-overview.png)
<!-- Replace with your own screenshot -->

---

## Features

### Messaging & Conversations
- **Public group chat, DMs & custom groups:** Switch seamlessly between the public group chat, private 1-on-1 conversations, and custom group chats with configurable group settings.
- **Guest mode:** Visitors can join immediately without creating an account (with daily message and call-time limits) and send emojis via the `+` menu.
- **Emojis & message reactions:**
  - Open the `+` menu and select **Emojis** to pick from 5 quick emojis or tap `+` to browse and search the full emoji library.
  - Messages containing only emojis are automatically rendered larger with a transparent background, just like stickers.
  - React directly to any message—text, photo, video, audio, or sticker—by left-clicking the message (or using the quick action button) to open the 5-emoji bar or full picker.
- **Silent public group chat by default:** Public group chat messages, unread indicators, and incoming/active call badges are silenced by default so they never distract you. You can opt in anytime from **Settings**.
- **Collapsible sidebar:** Expand or collapse the desktop conversation sidebar; your preference is remembered across visits.
- **Replies, editing & deletion:** Full message interactions including replies, editing, deleting, delivery ticks, and smooth send animations.
- **Resilient message rendering:** Empty or unreadable messages display a safe fallback message instead of blank bubbles, and original ciphertext is preserved safely across server writes.

![Emojis and message reactions](./screenshots/emojis-reactions.png)
<!-- Replace with your own screenshot -->

### Voice Calls, Video Calls & Screen Sharing
- **WebRTC calling:** Low-latency 1-on-1 and group voice calls, video calls, and screen sharing with active-speaker detection.
- **Flexible call controls:** Answer or **Decline** calls from the incoming call popup, the top call banner, or directly from the active call message card inside the chat.
- **Smart call banner:** The top active-call banner automatically hides whenever the ongoing call message card is visible in the viewport, and reappears as soon as you scroll away so calls never appear duplicated.
- **Accurate camera orientation:** Local video preview orientation matches what the other participant sees (no unexpected mirroring).
- **In-call extras:** Virtual backgrounds, voice/audio effects, soundboard, and live sticker reactions during calls.
- **Connection stability:** Built-in renegotiation handling, ICE restarts with backoff, and safeguards that prevent group declines from disconnecting other participants or causing duplicate self-notifications.

![Video call and screen sharing](./screenshots/video-call.png)
<!-- Replace with your own screenshot -->

### Voice Messages, Media & Built-in File Viewers
- **Voice messages with universal playback:** Record voice notes directly from the chat with live waveform visualization. The server automatically provides on-demand and background-warmed M4A/AAC transcoding (`?format=m4a`) via FFmpeg so `.weba`, `.ogg`, and `.opus` recordings play reliably across browsers—including Safari and iOS. Includes automatic fallback sources and tap-to-retry on playback failures.
- **Media uploads & Data Saver:** Share photos, videos, and files with a fullscreen lightbox, smart image preloading, and an optional Data Saver mode (`saver=1`).
- **Rich in-app file viewers & visualizers:** Preview attachments without leaving the chat:
  - **Documents:** Markdown, PDF, and DOCX (`marked`, `mammoth`)
  - **Spreadsheets & Code/Data:** Tabular previews, syntax/code & structured data viewing
  - **3D Models:** Interactive WebGL viewer (`three`)
  - **Archives:** Browse ZIP contents (`jszip`)
  - **Fonts, Audio Visualizers & Special Images/Hex**
- **Custom Sticker Maker:** Create stickers from images with client-side background removal (LiteRT / U2NetP segmentation), save stickers from conversations, and manage your personal sticker tray.
- **AI Image Generation:** Generate images directly from the chat or sticker maker via server-side integrations.

![Media viewer and sticker maker](./screenshots/media-stickers.png)
<!-- Replace with your own screenshot -->

### Security, Privacy & Moderation
- **Encryption at rest:** Messages and moderation records are encrypted with **AES-256-GCM** using HKDF-derived keys from `MESSAGE_ENCRYPTION_KEY`, with automatic fallback-key decryption and seamless migration to prevent data loss across key updates.
- **Encrypted Firestore cloud backups:** Signed-in accounts sync encrypted chats and messages to Firebase Firestore. On restore, the server validates records, skips empty ghost entries, and heals previously blank messages when valid backup data exists.
- **Authentication & account controls:** Session cookies, Google sign-in via Firebase Auth, optional email verification codes (Resend or SMTP), user profiles, and verified badges.
- **Safety & moderation tools:** Block users (freezing DMs between blocked accounts), submit user reports, request unblocks, and manage community safety.
- **Built-in legal documents:** Full **Privacy Policy** and **Terms of Service** modals accessible directly from the sign-in screen.

![Settings and privacy](./screenshots/settings-privacy.png)
<!-- Replace with your own screenshot -->

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Lucide React, DOMPurify, Three.js, Marked, Mammoth, JSZip, LiteRT.js
- **Backend:** Node.js, Express, WebSockets (`ws`), Multer, Nodemailer
- **Auth & Cloud Backup:** Firebase Authentication & Cloud Firestore (`firebase`, `firebase-admin`)
- **Media Processing:** FFmpeg / FFprobe *(optional but recommended for Data Saver compression and universal M4A audio fallback)*
- **AI Integrations:** Google Gemini API (`@google/genai`), Cloudflare Workers AI (FLUX)

---

## Prerequisites

- **Node.js** 20+ (recommended)
- **npm**
- **FFmpeg & FFprobe** *(optional, strongly recommended)* for media optimization and universal M4A/AAC voice message playback on Safari/iOS
- **Firebase configuration** (`firebase-applet-config.json` and `firestore.rules`) if using Google sign-in and encrypted Firestore backups

---

## Getting Started

1. **Clone the repository and install dependencies**
   ```bash
   git clone <repository-url>
   cd <project-directory>
   npm install
