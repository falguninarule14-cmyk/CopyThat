# CopyThat - Secure E2EE Messaging Platform

CopyThat is a premium, state-of-the-art Web application designed for secure, real-time, end-to-end encrypted (E2EE) messaging, voice/video calling, and interactive social features (status stories, avatars, emojis, and GIFs). Built on top of React, TypeScript, Vite, and Firebase.

---

## 🚀 Key Features

### 🛡️ 1. End-to-End Encryption (E2EE)
- All chat messages, images, and audio notes are encrypted **client-side** using the browser's Web Crypto API (`SubtleCrypto` using AES-GCM).
- Shared cryptographic keys are derived locally using Diffie-Hellman key exchange and are never sent to the server.
- The server (Firebase) acts as a trustless relay, storing only ciphertext and initialization vectors (IVs).

### 📞 2. WebRTC Voice & Video Calling
- Direct peer-to-peer calling using standard WebRTC APIs.
- Real-time signaling coordinates SDP offers, answers, and ICE candidates dynamically via Firebase Realtime Database.
- High-definition video with a local picture-in-picture stream, call ringing/notification states, and global signaling listeners.

### 🎭 3. Dynamic Avatar & Status Stories
- Users can roll, upload, and update their profiles and avatars.
- Interactive transient status stories allow users to share media/text updates.
- Centralized privacy controls enable users to configure who can view their status.

### 💬 4. Emoji & GIF Picker
- Expanded, tabbed emoji picker containing categorized smileys and gestures.
- Built-in GIPHY search and trending GIF selector, with a local fallback using stable GitHub-hosted reaction GIFs to guarantee uptime.

---

## 🛠️ Tech Stack & Architecture

- **Frontend Core**: React 19 (TypeScript, Vite)
- **Styling**: Modern, premium Vanilla CSS with custom properties, glassmorphism effects, and micro-animations.
- **Backend & Database Services**:
  - **Firebase Authentication**: Secure user login and signup.
  - **Firebase Realtime Database (RTDB)**: Real-time status syncing, WebRTC call signaling, and message relays.
  - **Cloud Firestore**: Persistent user profile information, contact lists, and activity logs.
- **Hosting**: Deployed on Vercel.

---

## 📂 Project Structure

- `src/components/` - React components including `ChatWindow`, `CallManager`, `EmojiGifPicker`, etc.
- `src/context/` - React Context providers (`AuthContext`) managing user session, typing states, and activity logs.
- `src/crypto.ts` - Client-side cryptographic helper functions (key generation, encryption, decryption).
- `public/` - Public assets including icons and default avatars.
- `database.rules.json` - Security rules for Firebase Realtime Database.
- `firestore.rules` - Security rules for Cloud Firestore.

---

## ⚙️ How to Pull, Build, and Run

### 1. Prerequisites
Ensure you have [Node.js](https://nodejs.org/) installed (v18+ recommended).

### 2. Installation
Clone the repository and install the dependencies:
```bash
git clone https://github.com/falguninarule14/CopyThat.git
cd CopyThat
npm install
```

### 3. Configure Firebase
Create a `.env` file in the root directory and add your Firebase configuration credentials:
```env
VITE_FIREBASE_API_KEY=your_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_auth_domain
VITE_FIREBASE_DATABASE_URL=your_database_url
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_storage_bucket
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

### 4. Running Locally
Start the development server:
```bash
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.

### 5. Production Build
Compile and bundle the project for production:
```bash
npm run build
```
The output files will be written to the `dist/` directory.

---

## 🔒 Security & Privacy Model

CopyThat operates on a **Zero-Knowledge** architecture:
1. **User Auth**: Secured via Firebase Auth.
2. **Database Security Rules**: Realtime Database and Cloud Firestore enforce strict access controls. A user can only read messages belonging to chats they are explicitly registered in.
3. **Signaling Security**: Calling signals (`/calls`) and user presence notifications (`/user_calls`) are accessible only by authorized participants.
