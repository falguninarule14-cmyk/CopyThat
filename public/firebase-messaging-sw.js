// Background service worker for Firebase Cloud Messaging
importScripts('https://www.gstatic.com/firebasejs/10.14.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyDz0vwe_0_blX2kWGpALveAozC51RuZ3hs",
  authDomain: "copy-that-467b6.firebaseapp.com",
  projectId: "copy-that-467b6",
  storageBucket: "copy-that-467b6.firebasestorage.app",
  messagingSenderId: "179938332341",
  appId: "1:179938332341:web:67e11dd867a8f9a09bf8fc"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  console.log('Received background message:', payload);
  
  const notificationTitle = payload.data?.title || 'New Message';
  const notificationOptions = {
    body: payload.data?.body || 'You received a new secure E2EE message.',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    data: {
      chatId: payload.data?.chatId
    }
  };

  self.registration.showNotification(notificationTitle, notificationOptions);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId;
  if (!chatId) return;

  const urlToOpen = new URL('/?chatId=' + chatId, self.location.origin).href;

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // Check if there is already a window open with this URL
      for (let i = 0; i < windowClients.length; i++) {
        const client = windowClients[i];
        if (client.url === urlToOpen && 'focus' in client) {
          return client.focus();
        }
      }
      // If not, open a new window
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});
