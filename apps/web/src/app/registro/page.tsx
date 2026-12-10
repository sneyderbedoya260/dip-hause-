import AuthForm from '@/components/AuthForm';
import { googleEnabled } from '@/lib/auth/google';

export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const q = await searchParams;
  return <main className="center"><AuthForm mode="register" audience="customer" next={q.next} error={q.error} google={googleEnabled()} /></main>;
}
