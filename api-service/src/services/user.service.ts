import { decryptPrivate, encryptPrivate, privateLookup } from "../infrastructure/private-data.js";
import { UserRepository, userRepository as defaultUserRepository } from "../repositories/user.repository.js";

export class UserService {
  constructor(private readonly users: UserRepository = defaultUserRepository) {}

  async listDirectoryUsers(currentUserId: string) {
    const rows = await this.users.findAllExcept(currentUserId);
    return rows.map((row) => ({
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
  }

  async markConversationRead(userId: string, peerId: string) {
    const lastReadAt = await this.users.markConversationRead(userId, peerId);
    return { ok: true, last_read_at: lastReadAt };
  }

  async getPublicKeyByPhone(phone: string) {
    const user = await this.users.findByPhoneHash(privateLookup(phone));
    if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
    if (!user.public_key) {
      throw Object.assign(new Error("Receiver has not set up encryption"), { statusCode: 409 });
    }
    return { id: user.id, public_key: user.public_key };
  }

  async updatePublicKey(userId: string, publicKey: string) {
    await this.users.updatePublicKey(userId, publicKey);
    return { ok: true };
  }

  async syncProfile(userId: string, phoneNumber: string, displayName: string) {
    await this.users.upsertProfile(
      userId,
      encryptPrivate(phoneNumber),
      privateLookup(phoneNumber),
      encryptPrivate(displayName),
    );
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
