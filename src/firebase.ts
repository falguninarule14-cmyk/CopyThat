// Firebase client initialization
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getDatabase } from 'firebase/database';
import { getMessaging } from 'firebase/messaging';

const firebaseConfig = {
  apiKey: "AIzaSyDz0vwe_0_blX2kWGpALveAozC51RuZ3hs",
  authDomain: "copy-that-467b6.firebaseapp.com",
  projectId: "copy-that-467b6",
  storageBucket: "copy-that-467b6.firebasestorage.app",
  messagingSenderId: "179938332341",
  appId: "1:179938332341:web:67e11dd867a8f9a09bf8fc",
  measurementId: "G-EFQDSDTBZ1",
  databaseURL: "https://copy-that-467b6-default-rtdb.firebaseio.com"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize services
export const auth = getAuth(app);
export const db = getDatabase(app);
export const messaging = typeof window !== 'undefined' ? getMessaging(app) : null;
export default app;
