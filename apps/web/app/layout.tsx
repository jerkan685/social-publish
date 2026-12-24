import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SocialPublish | Tu contenido, en todas partes',
  description: 'Un espacio para preparar tus videos, revisar tus destinos y simular publicaciones multiplataforma.',
};

export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) {
  return <html lang="es"><body>{children}</body></html>;
}
