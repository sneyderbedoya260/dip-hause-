import { redirect } from 'next/navigation';
import AuthForm from '@/components/AuthForm';
import { serverUser } from '@/lib/auth/guard';
import { googleEnabled } from '@/lib/auth/google';

export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string; mfa?: string }> }) {
  if (await serverUser('staff')) redirect('/admin');
  const q = await searchParams;
  return <main className="center"><AuthForm mode="login" audience="staff" error={q.error} mfaCookie={q.mfa === '1'} google={googleEnabled() && process.env.GOOGLE_STAFF_LOGIN !== 'false'} /></main>;
}
