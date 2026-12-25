import { decryptPrivate, encryptPrivate, privateLookup } from "../infrastructure/private-data.js";
import { deleteCache, getCache, setCache } from "../infrastructure/redis.js";
import { type UserRepository, userRepository as defaultUserRepository } from "../repositories/user.repository.js";

const PUBKEY_CACHE_TTL_SECONDS = 300;
const DIRECTORY_CACHE_TTL_SECONDS = 10;

function pubKeyCacheKey(phoneHash: string): string {
  return `pubkey:${phoneHash}`;
}

export function directoryCacheKey(userId: string): string {
  return `directory:${userId}`;
}

export async function invalidateDirectoryCache(...userIds: string[]): Promise<void> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (unique.length === 0) return;
  await deleteCache(...unique.map(directoryCacheKey));
}

export class UserService {
  constructor(private readonly users: UserRepository = defaultUserRepository) {}

  async listDirectoryUsers(currentUserId: string) {
    const cacheKey = directoryCacheKey(currentUserId);
    const cached = await getCache<Array<Record<string, unknown>>>(cacheKey);
    if (cached) return cached;

    const rows = await this.users.findAllExcept(currentUserId);
    const mapped = rows.map((row) => ({
      id: row.id,
      display_name: row.display_name ? decryptPrivate(row.display_name) : "",
      phone_number: row.phone_number ? decryptPrivate(row.phone_number) : "",
      public_key: row.public_key ?? null,
      has_public_key: Boolean(row.has_public_key),
      last_message_id: row.last_message_id ?? null,
      last_message_at: row.last_message_at ?? null,
      last_message_status: row.last_message_status ?? null,
      last_message_sender_id: row.last_message_sender_id ?? null,
      last_message_ciphertext: row.last_message_ciphertext ?? null,
      last_message_iv: row.last_message_iv ?? null,
      last_message_has_attachment: Boolean(row.last_message_has_attachment),
      unread_count: Number(row.unread_count ?? 0),
    }));
    await setCache(cacheKey, mapped, DIRECTORY_CACHE_TTL_SECONDS);
    return mapped;
  }

  async markConversationRead(userId: string, peerId: string) {
    const lastReadAt = await this.users.markConversationRead(userId, peerId);
    await invalidateDirectoryCache(userId);
    return { ok: true, last_read_at: lastReadAt };
  }

  async getPublicKeyByPhone(phone: string) {
    const phoneHash = privateLookup(phone);
    const cacheKey = pubKeyCacheKey(phoneHash);
    const cached = await getCache<{ id: string; public_key: string }>(cacheKey);
    if (cached) return cached;

    const user = await this.users.findByPhoneHash(phoneHash);
    if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
    if (!user.public_key) {
      throw Object.assign(new Error("Receiver has not set up encryption"), { statusCode: 409 });
    }
    const payload = { id: user.id, public_key: user.public_key };
    await setCache(cacheKey, payload, PUBKEY_CACHE_TTL_SECONDS);
    return payload;
  }

  async updatePublicKey(userId: string, publicKey: string) {
    await this.users.updatePublicKey(userId, publicKey);
    const storedPhone = await this.users.findPhoneById(userId);
    if (storedPhone) {
      await deleteCache(pubKeyCacheKey(privateLookup(decryptPrivate(storedPhone))));
    }
    await invalidateDirectoryCache(userId);
    return { ok: true };
  }

  async syncProfile(userId: string, phoneNumber: string, displayName: string) {
    const phoneHash = privateLookup(phoneNumber);
    await this.users.upsertProfile(
      userId,
      encryptPrivate(phoneNumber),
      phoneHash,
      encryptPrivate(displayName),
    );
    await deleteCache(pubKeyCacheKey(phoneHash));
    await invalidateDirectoryCache(userId);
    return { id: userId, phone_number: phoneNumber, display_name: displayName };
  }

  async assertSenderPhoneMatches(userId: string, expectedPhone: string): Promise<void> {
    const storedPhone = await this.users.findPhoneById(userId);
    if (!storedPhone || decryptPrivate(storedPhone) !== expectedPhone) {
      throw Object.assign(new Error("Sender phone does not match authenticated user"), {
        statusCode: 403,
      });
    }
  }
}

export const userService = new UserService();
