import { handleForumWebhook } from '@/lib/server/telegram-forum';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handleForumWebhook;
