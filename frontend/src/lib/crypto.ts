const databaseName = "messaging-client-keys";
const storeName = "keys";

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readKey<T>(name: string): Promise<T | undefined> {
  const db = await openKeyDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const request = tx.objectStore(storeName).get(name);
    request.onsuccess = () => { db.close(); resolve(request.result as T | undefined); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}
async function writeKey(name: string, value: unknown): Promise<void> {
  const db = await openKeyDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value, name);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

const inFlightKeyPairs = new Map<string, Promise<{ privateKey: CryptoKey; publicKey: JsonWebKey }>>();

export async function getOrCreateKeyPair(userId: string): Promise<{ privateKey: CryptoKey; publicKey: JsonWebKey }> {
  const existing = inFlightKeyPairs.get(userId);
  if (existing) return existing;

  const task = (async () => {
    const privateKey = await readKey<CryptoKey>(`${userId}:private`);
    const storedPublic = await readKey<string>(`${userId}:public`);
    if (privateKey && storedPublic) return { privateKey, publicKey: JSON.parse(storedPublic) as JsonWebKey };
    const generated = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
    const publicKey = await crypto.subtle.exportKey("jwk", generated.publicKey);
    const privateJwk = await crypto.subtle.exportKey("jwk", generated.privateKey);
    const protectedPrivateKey = await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    await writeKey(`${userId}:private`, protectedPrivateKey);
    await writeKey(`${userId}:public`, JSON.stringify(publicKey));
    return { privateKey: protectedPrivateKey, publicKey };
  })();

  inFlightKeyPairs.set(userId, task);
  try {
    return await task;
  } finally {
    inFlightKeyPairs.delete(userId);
  }
}

export async function encryptMessage(plaintext: string, privateKey: CryptoKey, receiverPublicJwk: JsonWebKey, senderPublicJwk: JsonWebKey): Promise<{ ciphertext: string; iv: string; fingerprint: string }> {
  const receiverPublicKey = await crypto.subtle.importKey("jwk", receiverPublicJwk, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const aesKey = await crypto.subtle.deriveKey({ name: "ECDH", public: receiverPublicKey }, privateKey, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, new TextEncoder().encode(plaintext));
  const fingerprintBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(senderPublicJwk)));
  return { ciphertext: toBase64(new Uint8Array(cipher)), iv: toBase64(iv), fingerprint: toBase64(new Uint8Array(fingerprintBytes)) };
}

export async function decryptMessage(ciphertext: string, iv: string, privateKey: CryptoKey, senderPublicJwk: JsonWebKey): Promise<string> {
  const senderPublicKey = await crypto.subtle.importKey("jwk", senderPublicJwk, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const aesKey = await crypto.subtle.deriveKey({ name: "ECDH", public: senderPublicKey }, privateKey, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv).buffer as ArrayBuffer }, aesKey, fromBase64(ciphertext).buffer as ArrayBuffer);
  return new TextDecoder().decode(plaintext);
}
export function toBase64(bytes: Uint8Array): string { return btoa(String.fromCharCode(...bytes)); }
export function fromBase64(value: string): Uint8Array { return Uint8Array.from(atob(value), (character) => character.charCodeAt(0)); }
