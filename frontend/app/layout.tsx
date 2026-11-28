import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'BolChaal — Speak Your Way There',
  description: 'Voice-first, landmark-based navigation prototype for Siddapura, Bengaluru.'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
