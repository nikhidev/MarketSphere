import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  title: 'MarketSphere | The independent marketplace',
  description: 'Discover thoughtful products from independent sellers.',
};
export default function Layout({children}: {children: React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
