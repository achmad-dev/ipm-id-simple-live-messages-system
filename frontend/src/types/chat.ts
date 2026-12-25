export type Identity = {
  id: string;
  email: string;
  phoneNumber?: string;
  displayName?: string;
  phone_number?: string;
  display_name?: string;
};

export type DirectoryUser = {
  id: string;
  display_name: string;
  phone_number: string;
  public_key: string | null;
  has_public_key: boolean;
  last_message_id: string | null;
  last_message_at: string | null;
  last_message_status: string | null;
  last_message_sender_id: string | null;
  last_message_ciphertext: string | null;
  last_message_iv: string | null;
  last_message_has_attachment: boolean;
  last_message_preview?: string | null;
  unread_count: number;
};

export type Message = {
  id: string;
  sender_id: string;
  receiver_id: string;
  body_ciphertext: string;
  encryption_iv: string;
  sender_key_fp: string;
  sender_public_key: string;
  receiver_public_key: string;
  sender_phone: string;
  attachment_url?: string;
  attachment_data?: string;
  status: string;
  created_at: string;
  receiver: string;
  plaintext?: string;
};
