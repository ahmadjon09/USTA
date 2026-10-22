import { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { withRepository } from '@/lib/server/repository';
import { authenticatedUser } from '@/lib/server/auth';
import { isDemo } from '@/lib/server/env';
import LoginForm from './login-form';
export const dynamic = 'force-dynamic';
export default async function LoginPage() {
  const request = new Request('http://internal/login', { headers: await headers() });
  const user = await withRepository((repo) => authenticatedUser(request, repo, true));
  if (user) redirect('/');
  return (
    <Suspense>
      <LoginForm demo={isDemo()} />
    </Suspense>
  );
}
