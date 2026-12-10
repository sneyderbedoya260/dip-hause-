import { redirect } from 'next/navigation';
import AuthForm from '@/components/AuthForm';
import { serverUser } from '@/lib/auth/guard';
import { googleEnabled } from '@/lib/auth/google';

export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  if (await serverUser('customer')) redirect('/mi-cuenta');
  const q = await searchParams;
  return <main className="center"><AuthForm mode="login" audience="customer" next={q.next} error={q.error} google={googleEnabled()} /></main>;
}
