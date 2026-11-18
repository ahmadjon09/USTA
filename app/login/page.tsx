import { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { withRepository } from '@/lib/server/repository';
import { authenticatedUser } from '@/lib/server/auth';
import { isDemo } from '@/lib/server/env';
import { safeLoginDestination } from '@/lib/return-to';
import LoginForm from './login-form';
export const dynamic = 'force-dynamic';
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const request = new Request('http://internal/login', { headers: await headers() });
  const user = await withRepository((repo) => authenticatedUser(request, repo, true));
  const { next } = await searchParams;
  if (user) redirect(safeLoginDestination(typeof next === 'string' ? next : undefined));
  return (
    <Suspense>
      <LoginForm demo={isDemo()} />
    </Suspense>
  );
}
