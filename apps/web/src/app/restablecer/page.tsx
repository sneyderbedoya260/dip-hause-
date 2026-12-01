import AuthForm from '@/components/AuthForm';
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <main className="center">{token ? <AuthForm mode="reset" audience="customer" token={token} /> : <p className="err">Enlace incompleto. Solicita uno nuevo.</p>}</main>;
}
