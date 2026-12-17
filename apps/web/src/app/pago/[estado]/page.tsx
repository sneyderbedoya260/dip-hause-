import RetryPay from './RetryPay';
const MSG: Record<string, [string, string]> = {
  exito: ['¡Anticipo recibido!', 'Tu horario quedó apartado. El administrador confirmará tu cita y te avisaremos por correo o teléfono.'],
  pendiente: ['Pago pendiente', 'Cuando se acredite el pago, tu reserva quedará registrada y te llegará un correo.'],
  error: ['No se pudo completar el pago', 'Tu horario sigue apartado unos minutos. Puedes intentar de nuevo.'],
};
export default async function Pago({ params, searchParams }: { params: Promise<{ estado: string }>; searchParams: Promise<{ external_reference?: string }> }) {
  const { estado } = await params; const { external_reference: ref } = await searchParams;
  const [t, d] = MSG[estado] ?? MSG.error;
  const appt = ref?.startsWith('appt:') ? ref.slice(5) : '';
  return <main className="center"><div><h2 className="sec" style={{ margin: 0 }}>{t}</h2><p className="sub" style={{ marginTop: 10 }}>{d}</p>
    {appt && estado !== 'exito' && <RetryPay appointmentId={appt} />}<a className="btn" href="/" style={{ marginTop: 10 }}>Volver al inicio</a></div></main>;
}
