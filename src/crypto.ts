// Client-side Cryptography Module using Web Crypto API (SubtleCrypto)

// Helper to convert ArrayBuffer to Base64 string
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const len = bytes.byteLength;
  const chunk = 8192;
  for (let i = 0; i < len; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return window.btoa(binary);
}

// Helper to convert Base64 string to ArrayBuffer
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

// Derive a symmetric Key Decryption Key (KDK) from a user password and salt using PBKDF2
export async function derivePasswordKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const passwordBuffer = encoder.encode(password);

  // Import the password as a raw key for PBKDF2
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    passwordBuffer,
    { name: 'PBKDF2' },
    false,
    ['deriveBits', 'deriveKey']
  );

  // Derive an AES-GCM 256-bit key from the password key
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as any,
      iterations: 100000,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false, // key is not extractable
    ['encrypt', 'decrypt']
  );
}

// Interface for encrypted data packaging
export interface EncryptedData {
  ciphertext: string;
  iv: string;
}

// Generate an ECDH key pair on Curve P-256
export async function generateE2EEKeyPair(): Promise<CryptoKeyPair> {
  return window.crypto.subtle.generateKey(
    {
      name: 'ECDH',
      namedCurve: 'P-256'
    },
    true, // keys are extractable (we need to export public key, and private key encrypted)
    ['deriveKey', 'deriveBits']
  );
}

// Export a public key to JWK format string
export async function exportPublicKey(publicKey: CryptoKey): Promise<string> {
  const jwk = await window.crypto.subtle.exportKey('jwk', publicKey);
  return JSON.stringify(jwk);
}

// Import a public key from JWK format string
export async function importPublicKey(jwkString: string): Promise<CryptoKey> {
  const jwk = JSON.parse(jwkString);
  return window.crypto.subtle.importKey(
    'jwk',
    jwk,
    {
      name: 'ECDH',
      namedCurve: 'P-256'
    },
    true,
    []
  );
}

// Encrypt the ECDH Private Key using the password-derived key
export async function encryptPrivateKey(
  privateKey: CryptoKey,
  passwordKey: CryptoKey
): Promise<EncryptedData> {
  const jwk = await window.crypto.subtle.exportKey('jwk', privateKey);
  const encoder = new TextEncoder();
  const jwkBuffer = encoder.encode(JSON.stringify(jwk));

  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv
    },
    passwordKey,
    jwkBuffer
  );

  return {
    ciphertext: arrayBufferToBase64(ciphertextBuffer),
    iv: arrayBufferToBase64(iv.buffer)
  };
}

// Decrypt the ECDH Private Key using the password-derived key
export async function decryptPrivateKey(
  encryptedData: EncryptedData,
  passwordKey: CryptoKey
): Promise<CryptoKey> {
  const ciphertext = base64ToArrayBuffer(encryptedData.ciphertext);
  const iv = base64ToArrayBuffer(encryptedData.iv);

  const jwkBuffer = await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: new Uint8Array(iv)
    },
    passwordKey,
    ciphertext
  );

  const decoder = new TextDecoder();
  const jwkString = decoder.decode(jwkBuffer);
  const jwk = JSON.parse(jwkString);

  return window.crypto.subtle.importKey(
    'jwk',
    jwk,
    {
      name: 'ECDH',
      namedCurve: 'P-256'
    },
    true,
    ['deriveKey', 'deriveBits']
  );
}

// Derive a message encryption/decryption key (AES-GCM-256) from my private key and their public key
export async function deriveSharedKey(
  myPrivateKey: CryptoKey,
  theirPublicKey: CryptoKey
): Promise<CryptoKey> {
  return window.crypto.subtle.deriveKey(
    {
      name: 'ECDH',
      public: theirPublicKey
    },
    myPrivateKey,
    {
      name: 'AES-GCM',
      length: 256
    },
    true, // allow export/extract if we want, or false. false is safer, but true allows debug if needed. Let's make it true for ease of session derivation if needed.
    ['encrypt', 'decrypt']
  );
}

// Encrypt a plaintext message string with an AES-GCM key
export async function encryptMessage(
  plaintext: string,
  aesKey: CryptoKey
): Promise<EncryptedData> {
  const encoder = new TextEncoder();
  const plaintextBuffer = encoder.encode(plaintext);

  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv
    },
    aesKey,
    plaintextBuffer
  );

  return {
    ciphertext: arrayBufferToBase64(ciphertextBuffer),
    iv: arrayBufferToBase64(iv.buffer)
  };
}

// Decrypt an encrypted message with an AES-GCM key
export async function decryptMessage(
  encryptedData: EncryptedData,
  aesKey: CryptoKey
): Promise<string> {
  const ciphertext = base64ToArrayBuffer(encryptedData.ciphertext);
  const iv = base64ToArrayBuffer(encryptedData.iv);

  const plaintextBuffer = await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: new Uint8Array(iv)
    },
    aesKey,
    ciphertext
  );

  const decoder = new TextDecoder();
  return decoder.decode(plaintextBuffer);
}
