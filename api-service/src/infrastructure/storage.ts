import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { logger } from "./logger.js";

const endpoint = process.env.S3_ENDPOINT;
const region = process.env.S3_REGION ?? "us-east-1";
const bucket = process.env.S3_BUCKET ?? "messaging-media";
const accessKeyId = process.env.S3_ACCESS_KEY;
const secretAccessKey = process.env.S3_SECRET_KEY;

let client: S3Client | undefined;
let bucketReady = false;

export function isStorageConfigured(): boolean {
  return Boolean(endpoint && accessKeyId && secretAccessKey);
}

function getClient(): S3Client {
  if (!isStorageConfigured()) {
    throw Object.assign(new Error("Object storage (RustFS) is not configured"), { statusCode: 503 });
  }
  if (!client) {
    client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: accessKeyId!,
        secretAccessKey: secretAccessKey!,
      },
    });
  }
  return client;
}

async function ensureBucket(): Promise<void> {
  if (bucketReady) return;
  const s3 = getClient();
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    bucketReady = true;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (error as { name?: string }).name === "NotFound" || (error as { name?: string }).name === "NoSuchBucket") {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      logger.info({ bucket }, "created RustFS bucket");
      bucketReady = true;
      return;
    }
    throw error;
  }
}

export async function uploadAttachment(key: string, bytes: Buffer, contentType: string): Promise<void> {
  const s3 = getClient();
  await ensureBucket();
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: bytes,
      ContentType: contentType,
    }),
  );
}

export async function getAttachment(key: string): Promise<{ bytes: Buffer; contentType: string }> {
  const s3 = getClient();
  const response = await s3.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );
  if (!response.Body) {
    throw Object.assign(new Error("Attachment body is empty"), { statusCode: 404 });
  }
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  return { bytes, contentType: response.ContentType ?? "image/webp" };
}

export async function deleteAttachment(key: string): Promise<void> {
  try {
    if (!isStorageConfigured()) return;
    await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    logger.warn({ err: error, key }, "failed to clean up RustFS object after rollback");
  }
}
