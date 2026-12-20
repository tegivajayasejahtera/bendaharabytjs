// API calls for the reminder center and Web Push subscription management.
import { api } from '$lib/api/client';
import type { RemindersPayload } from './helpers';

export type { ReminderItem, RemindersPayload } from './helpers';

export interface PushConfig {
  push_enabled: boolean;
  public_key: string | null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface TestPushResult {
  ok: boolean;
  sent: number;
  failed: number;
  pruned: number;
}

export function getReminders(): Promise<RemindersPayload> {
  return api<RemindersPayload>('/reminders');
}

export function getPushConfig(): Promise<PushConfig> {
  return api<PushConfig>('/notifications/config');
}

export function subscribePush(input: PushSubscriptionInput): Promise<{ ok: boolean; id: string }> {
  return api<{ ok: boolean; id: string }>('/notifications/subscribe', { method: 'POST', body: input });
}

export function unsubscribePush(endpoint: string): Promise<{ ok: boolean; removed: number }> {
  return api<{ ok: boolean; removed: number }>('/notifications/unsubscribe', { method: 'POST', body: { endpoint } });
}

export function sendTestPush(): Promise<TestPushResult> {
  return api<TestPushResult>('/notifications/test', { method: 'POST', body: {} });
}
