export function deliveryDelayMs(): number {
  const min = Number(process.env.DELIVERY_MIN_DELAY_MS ?? 2000);
  const max = Number(process.env.DELIVERY_MAX_DELAY_MS ?? 5000);
  return min + Math.random() * Math.max(0, max - min);
}

export function simulatedOutcome(): "sent" | "failed" {
  // return Math.random() < 0.95 ? "sent" : "failed";
  return "sent";
}
